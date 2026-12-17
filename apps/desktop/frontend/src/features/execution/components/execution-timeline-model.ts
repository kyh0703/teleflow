import type { ActionLog, SIPMessageDetail } from '../types/execution';
import type { consoleInspector } from './console-inspector-messages';
import { registrationEndpoint } from '../lib/sip-wire';

export type TimelineLane = {
  id: string;
  kind: 'instance' | 'pbx' | 'peer';
  label: string;
};

export type TimelineRow = {
  id: string;
  label: string;
  meta: string;
  timestamp: number;
  timestampMicros?: number;
  log: ActionLog;
  reInvite?: boolean;
};

export type TimelineGroupKind = 'register' | 'call' | 'unassigned' | 'pbx';

type PbxDialog = {
  ids: string[];
  title: string;
};

export type TimelineGroup = {
  id: string;
  kind: TimelineGroupKind;
  metaLabel: string;
  title: string;
  status: string;
  latestTimestamp: number;
  messageCount: number;
  lanes: TimelineLane[];
  rows: TimelineRow[];
  messages: ActionLog[];
  dialogs?: PbxDialog[];
};

export const PBX_LANE_ID = '__pbx__';

export function formatTime(timestamp: number, timestampMicros?: number): string {
  const date = new Date(timestamp);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  const fraction = timestampMicros === undefined
    ? String(date.getMilliseconds()).padStart(3, '0')
    : String(timestampMicros % 1_000_000).padStart(6, '0');
  return `${hours}:${minutes}:${seconds}.${fraction}`;
}

function formatMessageMeta(note?: string): string {
  return note ? `note=${note}` : '';
}

export function formatMessageLabel(detail?: SIPMessageDetail): string {
  if (!detail) {
    return '';
  }

  if (detail.messageType === 'response' && detail.responseCode) {
    const suffix = detail.method === 'CANCEL' ? ' (CANCEL)' : '';
    return `${detail.responseCode}${detail.reasonPhrase ? ` ${detail.reasonPhrase}` : ''}${suffix}`;
  }

  if (detail.method) {
    return detail.method === 'INVITE' && detail.inDialog ? 're-INVITE' : detail.method;
  }

  if (detail.responseCode) {
    return `${detail.responseCode}${detail.reasonPhrase ? ` ${detail.reasonPhrase}` : ''}`;
  }

  return '';
}

export function getEffectiveCallId(log: ActionLog): string | null {
  const callId = log.sipMessage?.callId || log.negotiatedAudio?.callId || log.callId || '';
  const trimmed = callId.trim();
  return trimmed ? trimmed : null;
}

function buildInstanceLanes(sipMessages: ActionLog[]): TimelineLane[] {
  const instances = new Map<string, TimelineLane>();
  for (const log of sipMessages) {
    if (!instances.has(log.instanceId)) {
      instances.set(log.instanceId, { id: log.instanceId, kind: 'instance', label: log.instanceLabel || log.instanceId });
    }
  }
  return [...instances.values()];
}

function buildPbxLanes(messages: ActionLog[]): TimelineLane[] {
  const lanes = buildInstanceLanes(messages);
  const caller = messages.find(({ sipMessage: sip }) =>
    sip?.method === 'INVITE' && sip.direction === 'sent' && !sip.responseCode && !sip.inDialog
  );
  const index = caller ? lanes.findIndex((lane) => lane.id === caller.instanceId) : -1;
  if (index > 0) lanes.unshift(...lanes.splice(index, 1));
  lanes.splice(1, 0, { id: PBX_LANE_ID, kind: 'pbx', label: 'PBX' });
  return lanes;
}

function buildPrimaryParticipants(messages: ActionLog[]): { from?: string; to?: string } {
  const invite = messages.find((message) => message.sipMessage?.method === 'INVITE');
  const detail = invite?.sipMessage || messages.find((message) => message.sipMessage?.from || message.sipMessage?.to)?.sipMessage;

  const from = detail?.from?.trim();
  const to = detail?.to?.trim();

  return {
    from: from || undefined,
    to: to || undefined,
  };
}

function inferPeerLabel(messages: ActionLog[], localLane?: TimelineLane): string {
  const { from, to } = buildPrimaryParticipants(messages);
  const localLabel = localLane?.label.trim();

  if (localLabel && from && to) {
    if (localLabel === from) {
      return to;
    }
    if (localLabel === to) {
      return from;
    }
  }

  const initial = messages.find((message) => message.sipMessage?.method === 'INVITE')?.sipMessage;
  if (initial && (initial.direction === 'received') !== Boolean(initial.responseCode)) return from || to || 'Remote';
  return to || from || 'Remote';
}

function buildTimelineLanes(messages: ActionLog[]): TimelineLane[] {
  if (messages.some((message) => message.sipMessage?.routeKind === 'pbx')) return buildPbxLanes(messages);
  const instanceLanes = buildInstanceLanes(messages);

  if (instanceLanes.length >= 2) {
    if (messages.every(log => log.sipMessage?.routeKind === 'direct')) return instanceLanes;
    return buildPbxLanes(messages);
  }

  if (instanceLanes.length === 1) {
    return [
      instanceLanes[0],
      { id: '__remote__', kind: 'peer', label: inferPeerLabel(messages, instanceLanes[0]) },
    ];
  }

  const { from, to } = buildPrimaryParticipants(messages);
  if (from || to) {
    return [
      { id: '__from__', kind: 'peer', label: from || 'Caller' },
      { id: PBX_LANE_ID, kind: 'pbx', label: 'PBX' },
      { id: '__to__', kind: 'peer', label: to || 'Callee' },
    ];
  }

  return [
    { id: PBX_LANE_ID, kind: 'pbx', label: 'PBX' },
  ];
}

function buildTimelineRows(sipMessages: ActionLog[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const renegotiations = new Set<string>();

  const sortedMessages = sipMessages
    .map((log, index) => ({ log, index, time: log.sipMessage?.timestampMicros ?? log.timestamp * 1000 }))
    .sort((a, b) => {
      if (a.time !== b.time) return a.time - b.time;

      if (
        typeof a.log.sequence === 'number' &&
        typeof b.log.sequence === 'number' &&
        a.log.sequence !== b.log.sequence
      ) {
        return a.log.sequence - b.log.sequence;
      }

      return a.index - b.index;
    });

  for (const { log } of sortedMessages) {
    if (!log.sipMessage) {
      continue;
    }

    const sip = log.sipMessage;
    const label = formatMessageLabel(sip);
    const meta = label === 're-INVITE' && sip.audioDirection ? sip.audioDirection : formatMessageMeta(sip.note);
    const isSent = sip.direction === 'sent';
    let reInvite = false;
    if (sip.method === 'INVITE' && (sip.inDialog || sip.responseCode && renegotiations.size > 0)) {
      const tx = JSON.stringify([log.instanceId, getEffectiveCallId(log), sip.branch, sip.cseq, isSent !== Boolean(sip.responseCode)]);
      if (!sip.responseCode) renegotiations.add(tx);
      reInvite = renegotiations.has(tx);
    }
    rows.push({
      id: `${log.instanceId}:${log.sequence ?? log.id}:${getEffectiveCallId(log)}`,
      log, label, meta, reInvite, timestamp: log.timestamp, timestampMicros: sip.timestampMicros,
    });
  }

  return rows;
}

function buildCallTitle(messages: ActionLog[], lanes: TimelineLane[]): string {
  const { from, to } = buildPrimaryParticipants(messages);

  if (from && to) {
    return `${from} -> ${to}`;
  }

  if (lanes.length === 2) {
    return `${lanes[0].label} -> ${lanes[1].label}`;
  }

  if (lanes.length === 1) {
    return lanes[0].label;
  }

  return 'Unassigned SIP';
}

function isFailureLabel(label: string): boolean {
  return label.startsWith('4') || label.startsWith('5') || label.startsWith('6');
}

export function isAuthChallengeRow(rows: TimelineRow[], rowIndex: number): boolean {
  const log = rows[rowIndex].log;
  const sip = log.sipMessage;
  if (!sip || (sip.responseCode !== 401 && sip.responseCode !== 407)) return false;
  const method = sip.method || 'REGISTER';
  if (method !== 'REGISTER' && method !== 'INVITE') return false;
  const id = getEffectiveCallId(log);
  if (!id || (method === 'INVITE' && sip.cseq == null)) return false;
  let original = false;
  for (let i = 0; i < rows.length; i++) {
    const request = rows[i].log;
    const msg = request.sipMessage;
    if (!msg || msg.responseCode || msg.method !== method || msg.direction === sip.direction ||
      request.instanceId !== log.instanceId || getEffectiveCallId(request) !== id) continue;
    if (i < rowIndex && msg.cseq === sip.cseq && (!sip.branch || msg.branch === sip.branch)) original = true;
    if (original && i > rowIndex && (sip.cseq == null || (msg.cseq != null && msg.cseq > sip.cseq)) &&
      !!msg.inDialog === !!sip.inDialog) return true;
  }
  return false;
}

function cancelledInvite(rows: TimelineRow[]): boolean {
  const request = rows.find((row) => row.label === 'CANCEL');
  const cancel = request?.log.sipMessage;
  if (!cancel?.callId || !cancel.branch || cancel.cseq == null) return false;
  let invite = false;
  let ok = false;
  let terminated = false;
  let ack = false;
  for (const row of rows) {
    const msg = row.log.sipMessage;
    if (!msg || msg.callId !== cancel.callId || msg.cseq !== cancel.cseq || msg.branch !== cancel.branch) continue;
    if (msg.method === 'INVITE' && !msg.responseCode) invite = true;
    if (msg.method === 'INVITE' && msg.responseCode === 487) terminated = true;
    if (msg.method === 'CANCEL' && msg.responseCode === 200) ok = true;
    if (msg.method === 'ACK' && !msg.responseCode) ack = true;
    if (msg.method === 'INVITE' && msg.responseCode && msg.responseCode >= 200 && msg.responseCode !== 487) return false;
  }
  return invite && ok && terminated && ack;
}

function buildCallStatus(rows: TimelineRow[]): string {
  if (cancelledInvite(rows)) return 'Cancelled';
  const labels = rows.filter((_, i) => !isAuthChallengeRow(rows, i)).map((row) => row.label);

  if (labels.some((label) => isFailureLabel(label))) {
    const failed = [...labels].reverse().find((label) => isFailureLabel(label));
    return failed || 'Failed';
  }

  if (labels.includes('ACK') && labels.some((label) => label.startsWith('200 '))) {
    return 'Connected';
  }

  if (labels.some((label) => label.startsWith('200 '))) {
    return 'Answered';
  }

  if (labels.some((label) => label.startsWith('180 '))) {
    return 'Ringing';
  }

  if (labels.some((label) => label.startsWith('100 '))) {
    return 'Trying';
  }

  return rows.at(-1)?.label || 'In Progress';
}

function buildRegisterStatus(rows: TimelineRow[]): string {
  const effectiveRows = rows.filter((_, index) => !isAuthChallengeRow(rows, index));
  const labels = effectiveRows.map((row) => row.label);

  if (labels.some((label) => isFailureLabel(label))) {
    const failed = [...labels].reverse().find((label) => isFailureLabel(label));
    return failed || 'Failed';
  }

  const success = [...effectiveRows].reverse().find((row) => /^2\d\d /.test(row.label));
  if (success) {
    return success.label;
  }

  const provisional = [...effectiveRows].reverse().find((row) => /^1\d\d /.test(row.label));
  if (provisional) {
    return provisional.label;
  }

  return effectiveRows.at(-1)?.label || rows.at(-1)?.label || 'In Progress';
}

function buildRegisterTitle(messages: ActionLog[], lanes: TimelineLane[]): string {
  const handset = lanes.find((lane) => lane.kind === 'peer');
  if (handset) return `${handset.label} Register`;
  const primaryInstance = lanes.find((lane) => lane.kind === 'instance')?.label;
  const { from } = buildPrimaryParticipants(messages);
  return `${primaryInstance || from || 'Unknown'} Register`;
}

function buildRegisterLanes(messages: ActionLog[]): TimelineLane[] {
  const instanceLanes = buildInstanceLanes(messages);
  if (instanceLanes.length > 0) {
    const inbound = messages.find(({ sipMessage }) =>
      sipMessage?.direction === 'received' && sipMessage.messageType === 'request'
    );
    if (inbound) {
      const accepted = messages.find(({ sipMessage }) => sipMessage?.direction === 'sent' && sipMessage.responseCode === 200);
      const label = accepted?.sipMessage?.from || inbound.sipMessage?.from || 'Remote';
      return [instanceLanes[0], { id: '__remote__', kind: 'peer', label }];
    }
    return [
      instanceLanes[0],
      { id: PBX_LANE_ID, kind: 'pbx', label: 'PBX' },
    ];
  }

  const { from } = buildPrimaryParticipants(messages);
  return [
    { id: '__register__', kind: 'instance', label: from || 'Unknown' },
    { id: PBX_LANE_ID, kind: 'pbx', label: 'PBX' },
  ];
}

export function buildRegisterGroups(registerMessages: ActionLog[]): TimelineGroup[] {
  const groups = new Map<string, ActionLog[]>();

  for (const message of registerMessages) {
    const instance = message.instanceId.trim() || message.instanceLabel?.trim() || '__unknown_register__';
    const endpoint = registrationEndpoint(message.sipMessage);
    const key = endpoint ? JSON.stringify([instance, endpoint]) : instance;
    const existing = groups.get(key);
    if (existing) {
      existing.push(message);
      continue;
    }
    groups.set(key, [message]);
  }

  return [...groups.entries()]
    .map(([instanceKey, messages]) => {
      const lanes = buildRegisterLanes(messages);
      const endpoint = registrationEndpoint(messages[0].sipMessage);
      const rows = buildTimelineRows(messages);
      const latestTimestamp = Math.max(...messages.map((message) => message.timestamp));
      const primaryInstanceLabel =
        messages.find((message) => message.instanceLabel?.trim())?.instanceLabel?.trim() ||
        lanes.find((lane) => lane.kind === 'instance')?.label ||
        instanceKey;

      return {
        id: `register:${instanceKey}`,
        kind: 'register' as const,
        metaLabel: endpoint || (primaryInstanceLabel === instanceKey ? instanceKey : `${primaryInstanceLabel} · ${instanceKey}`),
        title: buildRegisterTitle(messages, lanes),
        status: buildRegisterStatus(rows),
        latestTimestamp,
        messageCount: messages.length,
        lanes,
        rows,
        messages,
      };
    })
    .sort((a, b) => b.latestTimestamp - a.latestTimestamp);
}

function buildPbxDialogs(rows: TimelineRow[]): PbxDialog[] {
  const invites = new Map<string, ActionLog>();
  const origins = new Map<string, string | null>();
  const markers = new Map<string, string | null>();
  for (const row of rows) {
    const log = row.log;
    const sip = log.sipMessage;
    if (!sip || sip.method === 'REGISTER') continue;
    const id = getEffectiveCallId(log);
    if (!id) continue;
    if (!invites.has(id)) invites.set(id, log);
    if (sip.method !== 'INVITE' || sip.responseCode || sip.inDialog || sip.toTag || sip.messageType === 'response') continue;
    if (sip.direction === 'sent' && invites.get(id)?.sipMessage?.direction !== 'sent') invites.set(id, log);
    const token = sip.correlationToken;
    if (typeof token !== 'string' || !token.trim()) continue;
    const previous = markers.get(id);
    markers.set(id, previous === undefined || previous === token ? token : null);
    if (sip.direction === 'sent') {
      const existing = origins.get(token);
      origins.set(token, existing === undefined || existing === id ? id : null);
    }
  }
  const dialogs = new Map<string, PbxDialog>();
  for (const [id, log] of invites) {
    const token = markers.get(id);
    const origin = token ? origins.get(token) : undefined;
    const source = origin && markers.get(origin) === token ? invites.get(origin) : undefined;
    const key = origin && source && source.instanceId !== log.instanceId &&
      (source.sipMessage?.timestampMicros ?? source.timestamp * 1000) <= (log.sipMessage?.timestampMicros ?? log.timestamp * 1000) ? origin : id;
    let dialog = dialogs.get(key);
    if (!dialog) {
      const sip = invites.get(key)?.sipMessage;
      dialog = { ids: [key], title: sip?.from && sip.to ? `${sip.from} → ${sip.to}` : key };
      dialogs.set(key, dialog);
    }
    if (key !== id) dialog.ids.push(id);
  }
  return [...dialogs.values()];
}

function buildPbxFlow(key: string, messages: ActionLog[]): TimelineGroup {
  const rows = buildTimelineRows(messages);
  const lanes = buildPbxLanes(messages);
  const dialogs = buildPbxDialogs(rows);
  const title = lanes.map((lane) => lane.label).join(' · ');
  if (dialogs.length > 1) {
    const index = new Map<string, number>();
    dialogs.forEach(({ ids }, i) => ids.forEach((id) => index.set(id, i + 1)));
    for (const row of rows) {
      const number = index.get(getEffectiveCallId(row.log) ?? '');
      if (number) row.meta = `#${number}${row.meta ? ` · ${row.meta}` : ''}`;
    }
  }
  const status = dialogs.length > 1 ? 'PBX' : buildCallStatus(rows);
  return {
    id: `pbx:${key}`, kind: 'pbx', metaLabel: title, title, dialogs, status,
    latestTimestamp: rows[rows.length - 1].timestamp, messageCount: messages.length, lanes, rows, messages,
  };
}

function registerCallIds(register: ActionLog[], stream: ActionLog[]) {
  const ids = new Set<string>();
  const add = (log: ActionLog) => {
    const id = getEffectiveCallId(log);
    if (id) ids.add(id);
  };
  for (const log of register) add(log);
  for (const log of stream) {
    if (log.sipMessage?.method?.trim().toUpperCase() === 'REGISTER') add(log);
  }
  return ids;
}

export function partitionPbxFlows(register: ActionLog[], calls: ActionLog[], combined: ActionLog[]) {
  const stream = register.length || calls.length ? calls : combined;
  const routes = new Map<string, ActionLog[]>();
  let registrationIds: Set<string> | undefined;
  let registrationLogs: ActionLog[] | undefined;
  let callLogs: ActionLog[] | undefined;
  for (let i = 0; i < stream.length; i++) {
    const log = stream[i];
    const sip = log.sipMessage;
    const method = sip?.method?.trim();
    const registration = method
      ? method.toUpperCase() === 'REGISTER'
      : (registrationIds ??= registerCallIds(register, stream)).has(getEffectiveCallId(log) ?? '');
    if (registration) {
      callLogs ??= stream.slice(0, i);
      registrationLogs ??= register.slice();
      registrationLogs.push(log);
    } else if (sip?.routeKind === 'pbx' && !sip.pool && log.instanceId) {
      callLogs ??= stream.slice(0, i);
      const key = sip.pbxId || log.instanceId;
      const route = routes.get(key);
      if (route) route.push(log);
      else routes.set(key, [log]);
    } else {
      callLogs?.push(log);
    }
  }
  const flows = Array.from(routes, ([key, messages]) => buildPbxFlow(key, messages));
  return { registrationLogs: registrationLogs ?? register, callLogs: callLogs ?? stream, flows };
}

export function filterPbxFlow(group: TimelineGroup, query: string | ReadonlySet<string>, exact = false): TimelineGroup | undefined {
  if (!query || !group.dialogs) return group;
  const matchesId = (id: string) => typeof query !== 'string' ? query.has(id) : exact ? id === query : id.includes(query);
  const dialogs = group.dialogs.filter((dialog) => dialog.ids.some(matchesId));
  if (!dialogs.length) return;
  const ids = new Set(dialogs.flatMap((dialog) => dialog.ids));
  const matches = (log: ActionLog) => {
    const id = getEffectiveCallId(log);
    return id && ids.has(id);
  };
  const messages = group.messages.filter(matches);
  const rows = group.rows.filter(row => matches(row.log));
  const lanes = buildPbxLanes(messages);
  const title = lanes.map((lane) => lane.label).join(' · ');
  return {
    ...group, dialogs, rows, messages, messageCount: messages.length, lanes, title, metaLabel: title,
    latestTimestamp: rows[rows.length - 1].timestamp,
    status: dialogs.length === 1 ? buildCallStatus(rows) : group.status,
  };
}

export function buildCallGroups(sipMessages: ActionLog[]): TimelineGroup[] {
  const groups = new Map<string, ActionLog[]>();
  const unassigned: ActionLog[] = [];

  for (const message of sipMessages) {
    const callId = getEffectiveCallId(message);
    if (!callId) {
      unassigned.push(message);
      continue;
    }

    const existing = groups.get(callId);
    if (existing) {
      existing.push(message);
      continue;
    }
    groups.set(callId, [message]);
  }

  const result: TimelineGroup[] = [...groups.entries()].map(([callId, messages]) => {
    const rows = buildTimelineRows(messages);
    const lanes = buildTimelineLanes(messages);
    const latestTimestamp = Math.max(...messages.map((message) => message.timestamp));
    return {
      id: callId,
      kind: 'call',
      metaLabel: callId,
      title: buildCallTitle(messages, lanes.filter((lane) => lane.kind !== 'pbx')),
      status: buildCallStatus(rows),
      latestTimestamp,
      messageCount: messages.length,
      lanes,
      rows,
      messages,
    };
  });

  if (unassigned.length) {
    const rows = buildTimelineRows(unassigned);
    const lanes = buildTimelineLanes(unassigned);
    result.push({
      id: '__unassigned__',
      kind: 'unassigned',
      metaLabel: 'No Call-ID',
      title: 'Unassigned SIP',
      status: buildCallStatus(rows),
      latestTimestamp: Math.max(...unassigned.map((message) => message.timestamp)),
      messageCount: unassigned.length,
      lanes,
      rows,
      messages: unassigned,
    });
  }

  return result.sort((a, b) => b.latestTimestamp - a.latestTimestamp);
}

export function getStatusTone(status: string): string {
  if (status.startsWith('4') || status.startsWith('5') || status.startsWith('6') || status === 'Failed') {
    return 'bg-destructive/10 text-destructive';
  }

  if (status === 'Connected' || status === 'Answered' || /^2\d\d /.test(status)) {
    return 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]';
  }

  if (status === 'Cancelled' || status === 'Ringing' || status === 'Trying' || /^1\d\d /.test(status)) {
    return 'bg-[var(--flow-event)] text-[var(--flow-event-ink)]';
  }

  return 'bg-muted text-muted-foreground';
}

export function getStatusSummary(status: string, labels: Record<keyof typeof consoleInspector.en.callStatus, string>): string {
  if (Object.hasOwn(labels, status)) return labels[status as keyof typeof labels];
  if (status.length > 22 && /^[456]\d\d /.test(status)) return `${status.slice(0, 3)} ${labels.Failed}`;
  return status;
}

export function resolveRowLaneIds(row: TimelineRow, lanes: TimelineLane[]): { fromLaneId?: string; toLaneId?: string } {
  const local = lanes.find(lane => lane.id === row.log.instanceId) ?? lanes.find(lane => lane.kind === 'instance');
  const remote = lanes.find(lane => lane.kind === 'pbx') ?? lanes.find(lane => lane.kind === 'peer')
    ?? lanes.find(lane => lane !== local);
  return row.log.sipMessage?.direction === 'sent'
    ? { fromLaneId: local?.id, toLaneId: remote?.id }
    : { fromLaneId: remote?.id, toLaneId: local?.id };
}

export function formatRawLogTitle(log: ActionLog, direction: string): string {
  const label = formatMessageLabel(log.sipMessage);
  return label ? `${direction} · ${label}` : direction;
}
