import type { ActionLog, SIPMessageDetail } from '../types/execution';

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
  sent?: ActionLog;
  received?: ActionLog;
};

export type TimelineGroupKind = 'register' | 'call' | 'unassigned';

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
};

export const PBX_LANE_ID = '__pbx__';
export const LANE_WIDTH = 150;
export const MESSAGE_HEIGHT = 40;
export const HEADER_HEIGHT = 30;
export const PADDING = 20;
export const TIMESTAMP_X = 8;

export function formatTime(timestamp: number): string {
  try {
    const d = new Date(timestamp);
    return `${d.getMinutes().toString().padStart(2, '0')}:${d.getSeconds().toString().padStart(2, '0')}.${d.getMilliseconds().toString().padStart(3, '0')}`;
  } catch {
    return String(timestamp);
  }
}

function formatMessageMeta(note?: string): string {
  return note ? `note=${note}` : '';
}

export function formatMessageLabel(detail?: SIPMessageDetail): string {
  if (!detail) {
    return '';
  }

  if (detail.messageType === 'response' && detail.responseCode) {
    return `${detail.responseCode}${detail.reasonPhrase ? ` ${detail.reasonPhrase}` : ''}`;
  }

  if (detail.method) {
    return detail.method;
  }

  if (detail.responseCode) {
    return `${detail.responseCode}${detail.reasonPhrase ? ` ${detail.reasonPhrase}` : ''}`;
  }

  return '';
}

function getEffectiveCallId(log: ActionLog): string | null {
  const callId = log.sipMessage?.callId || log.callId || '';
  const trimmed = callId.trim();
  return trimmed ? trimmed : null;
}

function buildInstanceLanes(sipMessages: ActionLog[]): TimelineLane[] {
  return [...new Set(sipMessages.map((log) => log.instanceId))].map((instanceId) => ({
    id: instanceId,
    kind: 'instance',
    label:
      sipMessages.find((log) => log.instanceId === instanceId)?.instanceLabel ||
      instanceId,
  }));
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

  return to || from || 'Remote';
}

function buildTimelineLanes(messages: ActionLog[]): TimelineLane[] {
  const instanceLanes = buildInstanceLanes(messages);

  if (instanceLanes.length >= 2) {
    const splitIndex = Math.ceil(instanceLanes.length / 2);
    return [
      ...instanceLanes.slice(0, splitIndex),
      { id: PBX_LANE_ID, kind: 'pbx', label: 'PBX' },
      ...instanceLanes.slice(splitIndex),
    ];
  }

  if (instanceLanes.length === 1) {
    return [
      instanceLanes[0],
      { id: PBX_LANE_ID, kind: 'pbx', label: 'PBX' },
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

function makeTraceKey(log: ActionLog): string {
  const detail = log.sipMessage;
  if (!detail) {
    return log.id;
  }

  return [
    detail.callId || log.callId || '',
    detail.messageType || '',
    detail.method || '',
    detail.responseCode || '',
    detail.reasonPhrase || '',
    detail.from || '',
    detail.to || '',
  ].join('|');
}

function buildTimelineRows(sipMessages: ActionLog[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const pendingSent = new Map<string, number[]>();
  const pendingReceived = new Map<string, number[]>();

  const sortedMessages = sipMessages
    .map((log, index) => ({ log, index }))
    .sort((a, b) => {
      if (a.log.timestamp !== b.log.timestamp) {
        return a.log.timestamp - b.log.timestamp;
      }

      if (
        typeof a.log.sequence === 'number' &&
        typeof b.log.sequence === 'number' &&
        a.log.sequence !== b.log.sequence
      ) {
        return a.log.sequence - b.log.sequence;
      }

      return a.index - b.index;
    });

  const takePendingIndex = (store: Map<string, number[]>, key: string): number | undefined => {
    const queue = store.get(key);
    if (!queue || queue.length === 0) {
      return undefined;
    }

    const rowIndex = queue.shift();
    if (!queue.length) {
      store.delete(key);
    }
    return rowIndex;
  };

  const pushPendingIndex = (store: Map<string, number[]>, key: string, rowIndex: number) => {
    const queue = store.get(key);
    if (queue) {
      queue.push(rowIndex);
      return;
    }
    store.set(key, [rowIndex]);
  };

  for (const { log } of sortedMessages) {
    if (!log.sipMessage) {
      continue;
    }

    const key = makeTraceKey(log);
    const label = formatMessageLabel(log.sipMessage);
    const meta = formatMessageMeta(log.sipMessage.note);
    const isSent = log.sipMessage.direction === 'sent';
    const pendingStore = isSent ? pendingReceived : pendingSent;
    const ownPendingStore = isSent ? pendingSent : pendingReceived;
    const matchedIndex = takePendingIndex(pendingStore, key);

    if (matchedIndex !== undefined) {
      const row = rows[matchedIndex];
      if (isSent) {
        row.sent = log;
      } else {
        row.received = log;
      }
      row.timestamp = Math.min(row.timestamp, log.timestamp);
      continue;
    }

    const rowIndex = rows.length;
    rows.push({
      id: key ? `${key}:${rowIndex}` : log.id,
      label,
      meta,
      timestamp: log.timestamp,
      sent: isSent ? log : undefined,
      received: isSent ? undefined : log,
    });
    pushPendingIndex(ownPendingStore, key, rowIndex);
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

export function isRegisterAuthChallengeRow(rows: TimelineRow[], rowIndex: number): boolean {
  const row = rows[rowIndex];
  const detail = row.sent?.sipMessage || row.received?.sipMessage;
  const responseCode = detail?.responseCode;
  if (responseCode !== 401 && responseCode !== 407) {
    return false;
  }

  const sawRegisterBefore = rows.slice(0, rowIndex).some((candidate) => candidate.label === 'REGISTER');
  const sawRegisterAfter = rows.slice(rowIndex + 1).some((candidate) => candidate.label === 'REGISTER');
  return sawRegisterBefore && sawRegisterAfter;
}

function buildCallStatus(rows: TimelineRow[]): string {
  const labels = rows.map((row) => row.label);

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
  const effectiveRows = rows.filter((_, index) => !isRegisterAuthChallengeRow(rows, index));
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

function isRegisterGroup(messages: ActionLog[]): boolean {
  const requestMethods = [...new Set(
    messages
      .map((message) => message.sipMessage?.method?.trim().toUpperCase())
      .filter((method): method is string => Boolean(method))
  )];

  return requestMethods.length > 0 && requestMethods.every((method) => method === 'REGISTER');
}

function buildRegisterTitle(messages: ActionLog[], lanes: TimelineLane[]): string {
  const primaryInstance = lanes.find((lane) => lane.kind === 'instance')?.label;
  const { from } = buildPrimaryParticipants(messages);
  return `${primaryInstance || from || 'Unknown'} Register`;
}

function buildRegisterLanes(messages: ActionLog[]): TimelineLane[] {
  const instanceLanes = buildInstanceLanes(messages);
  if (instanceLanes.length > 0) {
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
    const key = message.instanceId.trim() || message.instanceLabel?.trim() || '__unknown_register__';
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
      const rows = buildTimelineRows(messages);
      const latestTimestamp = Math.max(...messages.map((message) => message.timestamp));
      const primaryInstanceLabel =
        messages.find((message) => message.instanceLabel?.trim())?.instanceLabel?.trim() ||
        lanes.find((lane) => lane.kind === 'instance')?.label ||
        instanceKey;

      return {
        id: `register:${instanceKey}`,
        kind: 'register' as const,
        metaLabel:
          primaryInstanceLabel === instanceKey ? instanceKey : `${primaryInstanceLabel} · ${instanceKey}`,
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
    const lanes = buildTimelineLanes(messages);
    const rows = buildTimelineRows(messages);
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
    const lanes = buildTimelineLanes(unassigned);
    const rows = buildTimelineRows(unassigned);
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

export function buildLegacyTimelineGroups(sipMessages: ActionLog[]): TimelineGroup[] {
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
    const lanes = buildTimelineLanes(messages);
    const rows = buildTimelineRows(messages);
    const latestTimestamp = Math.max(...messages.map((message) => message.timestamp));
    const kind: TimelineGroupKind = isRegisterGroup(messages) ? 'register' : 'call';

    return {
      id: callId,
      kind,
      metaLabel: callId,
      title:
        kind === 'register'
          ? buildRegisterTitle(messages, lanes)
          : buildCallTitle(messages, lanes.filter((lane) => lane.kind !== 'pbx')),
      status: kind === 'register' ? buildRegisterStatus(rows) : buildCallStatus(rows),
      latestTimestamp,
      messageCount: messages.length,
      lanes,
      rows,
      messages,
    };
  });

  if (unassigned.length) {
    const lanes = buildTimelineLanes(unassigned);
    const rows = buildTimelineRows(unassigned);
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

export function getRowColor(detail?: SIPMessageDetail, treatAsChallenge = false): { stroke: string; marker: string } {
  if (treatAsChallenge) {
    return { stroke: '#0071e3', marker: 'url(#arrowhead-blue)' };
  }

  const isError = detail?.responseCode && detail.responseCode >= 400;
  if (isError) {
    return { stroke: '#b42318', marker: 'url(#arrowhead-red)' };
  }

  return { stroke: '#0071e3', marker: 'url(#arrowhead-blue)' };
}

export function getStatusTone(status: string): string {
  if (status.startsWith('4') || status.startsWith('5') || status.startsWith('6') || status === 'Failed') {
    return 'border-[#ffd0c7] bg-[#fff1ee] text-[#7a1f15] dark:border-[#7a1f15] dark:bg-[#2a1715] dark:text-[#ffb4a8]';
  }

  if (status === 'Connected' || status === 'Answered' || /^2\d\d /.test(status)) {
    return 'border-primary/20 bg-primary/[0.08] text-[var(--accent-text)]';
  }

  if (status === 'Ringing' || status === 'Trying' || /^1\d\d /.test(status)) {
    return 'border-[#d2d2d7] bg-[#fafafc] text-[#1d1d1f] dark:border-white/14 dark:bg-[#2a2a2d] dark:text-white';
  }

  return 'border-[#d2d2d7] bg-[#fafafc] text-[#6e6e73] dark:border-white/14 dark:bg-[#2a2a2d] dark:text-white/72';
}

export function getStatusSummary(status: string): string {
  if (status.length <= 22) {
    return status;
  }

  if (/^[456]\d\d /.test(status)) {
    return `${status.slice(0, 3)} Failed`;
  }

  return status;
}

export function getLaneX(laneIndex: number): number {
  return PADDING + laneIndex * LANE_WIDTH + LANE_WIDTH / 2;
}

export function resolveRowLaneIds(row: TimelineRow, lanes: TimelineLane[]): { fromLaneId?: string; toLaneId?: string } {
  const pbxLane = lanes.find((lane) => lane.kind === 'pbx');
  const peerLane = lanes.find((lane) => lane.kind === 'peer');
  const instanceLanes = lanes.filter((lane) => lane.kind === 'instance');
  const fallbackInstance = instanceLanes[0];

  const actualSenderLane = row.sent ? lanes.find((lane) => lane.id === row.sent?.instanceId) : undefined;
  const actualReceiverLane = row.received ? lanes.find((lane) => lane.id === row.received?.instanceId) : undefined;

  if (actualSenderLane && actualReceiverLane) {
    return {
      fromLaneId: actualSenderLane.id,
      toLaneId: actualReceiverLane.id,
    };
  }

  if (actualSenderLane && peerLane) {
    return {
      fromLaneId: actualSenderLane.id,
      toLaneId: peerLane.id,
    };
  }

  if (actualReceiverLane && peerLane) {
    return {
      fromLaneId: peerLane.id,
      toLaneId: actualReceiverLane.id,
    };
  }

  if (actualSenderLane && pbxLane) {
    return {
      fromLaneId: actualSenderLane.id,
      toLaneId: pbxLane.id,
    };
  }

  if (actualReceiverLane && pbxLane) {
    return {
      fromLaneId: pbxLane.id,
      toLaneId: actualReceiverLane.id,
    };
  }

  if (fallbackInstance && peerLane) {
    return row.received
      ? { fromLaneId: peerLane.id, toLaneId: fallbackInstance.id }
      : { fromLaneId: fallbackInstance.id, toLaneId: peerLane.id };
  }

  if (fallbackInstance && pbxLane) {
    return row.received
      ? { fromLaneId: pbxLane.id, toLaneId: fallbackInstance.id }
      : { fromLaneId: fallbackInstance.id, toLaneId: pbxLane.id };
  }

  return {};
}

export function getRowLogs(row: TimelineRow): ActionLog[] {
  return [row.sent, row.received].filter((log): log is ActionLog => Boolean(log));
}

export function formatRawLogTitle(log: ActionLog): string {
  const label = formatMessageLabel(log.sipMessage);
  return `${log.sipMessage?.direction === 'received' ? 'Received' : 'Sent'}${label ? ` · ${label}` : ''}`;
}
