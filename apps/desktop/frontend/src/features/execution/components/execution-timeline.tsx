import { useEffect, useMemo, useRef, useState } from 'react';
import {
  useExecutionCallMessages,
  useExecutionRegisterMessages,
  useExecutionSipMessages,
} from '../store/execution-store';
import type { ActionLog, SIPMessageDetail } from '../types/execution';

type TimelineLane = {
  id: string;
  kind: 'instance' | 'pbx' | 'peer';
  label: string;
};

type TimelineRow = {
  id: string;
  label: string;
  meta: string;
  timestamp: number;
  sent?: ActionLog;
  received?: ActionLog;
};

type TimelineGroupKind = 'register' | 'call' | 'unassigned';

type TimelineGroup = {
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

const PBX_LANE_ID = '__pbx__';
const LANE_WIDTH = 150;
const MESSAGE_HEIGHT = 40;
const HEADER_HEIGHT = 30;
const PADDING = 20;
const TIMESTAMP_X = 8;

function formatTime(timestamp: number): string {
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

function formatMessageLabel(detail?: SIPMessageDetail): string {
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

function isRegisterAuthChallengeRow(rows: TimelineRow[], rowIndex: number): boolean {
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

function buildRegisterGroups(registerMessages: ActionLog[]): TimelineGroup[] {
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

function buildCallGroups(sipMessages: ActionLog[]): TimelineGroup[] {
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

function buildLegacyTimelineGroups(sipMessages: ActionLog[]): TimelineGroup[] {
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

function getRowColor(detail?: SIPMessageDetail, treatAsChallenge = false): { stroke: string; marker: string } {
  if (treatAsChallenge) {
    return { stroke: '#0071e3', marker: 'url(#arrowhead-blue)' };
  }

  const isError = detail?.responseCode && detail.responseCode >= 400;
  if (isError) {
    return { stroke: '#b42318', marker: 'url(#arrowhead-red)' };
  }

  return { stroke: '#0071e3', marker: 'url(#arrowhead-blue)' };
}

function getStatusTone(status: string): string {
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

function getStatusSummary(status: string): string {
  if (status.length <= 22) {
    return status;
  }

  if (/^[456]\d\d /.test(status)) {
    return `${status.slice(0, 3)} Failed`;
  }

  return status;
}

function getRowGradientId(detail?: SIPMessageDetail, treatAsChallenge = false): string {
  if (treatAsChallenge) {
    return 'timeline-flow-blue';
  }

  if (detail?.responseCode && detail.responseCode >= 400) {
    return 'timeline-flow-red';
  }

  return 'timeline-flow-blue';
}

function getLaneX(laneIndex: number): number {
  return PADDING + laneIndex * LANE_WIDTH + LANE_WIDTH / 2;
}

function resolveRowLaneIds(row: TimelineRow, lanes: TimelineLane[]): { fromLaneId?: string; toLaneId?: string } {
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

function getRowLogs(row: TimelineRow): ActionLog[] {
  return [row.sent, row.received].filter((log): log is ActionLog => Boolean(log));
}

function formatRawLogTitle(log: ActionLog): string {
  const label = formatMessageLabel(log.sipMessage);
  return `${log.sipMessage?.direction === 'received' ? 'Received' : 'Sent'}${label ? ` · ${label}` : ''}`;
}

export function ExecutionTimeline() {
  const sipMessages = useExecutionSipMessages();
  const registerMessages = useExecutionRegisterMessages();
  const callMessages = useExecutionCallMessages();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const useSeparatedStreams = registerMessages.length > 0 || callMessages.length > 0 || sipMessages.length === 0;
  const legacyTimelineGroups = useMemo(
    () => (useSeparatedStreams ? [] : buildLegacyTimelineGroups(sipMessages)),
    [sipMessages, useSeparatedStreams]
  );
  const registerGroups = useMemo(
    () =>
      useSeparatedStreams
        ? buildRegisterGroups(registerMessages)
        : legacyTimelineGroups.filter((group) => group.kind === 'register'),
    [legacyTimelineGroups, registerMessages, useSeparatedStreams]
  );
  const callGroups = useMemo(
    () =>
      useSeparatedStreams
        ? buildCallGroups(callMessages)
        : legacyTimelineGroups.filter((group) => group.kind !== 'register'),
    [callMessages, legacyTimelineGroups, useSeparatedStreams]
  );
  const timelineGroups = useMemo(
    () => [...registerGroups, ...callGroups].sort((a, b) => b.latestTimestamp - a.latestTimestamp),
    [callGroups, registerGroups]
  );

  useEffect(() => {
    if (!timelineGroups.length) {
      setSelectedCallId(null);
      return;
    }

    setSelectedCallId((current) => {
      if (current && timelineGroups.some((group) => group.id === current)) {
        return current;
      }
      return timelineGroups[0].id;
    });
  }, [timelineGroups]);

  const selectedGroup = timelineGroups.find((group) => group.id === selectedCallId) || timelineGroups[0] || null;
  const selectedRawRow = useMemo(
    () => selectedGroup?.rows.find((row) => row.id === selectedRowId) || null,
    [selectedGroup, selectedRowId]
  );

  useEffect(() => {
    if (!selectedGroup || !selectedRowId) {
      return;
    }
    if (!selectedGroup.rows.some((row) => row.id === selectedRowId)) {
      setSelectedRowId(null);
    }
  }, [selectedGroup, selectedRowId]);

  const checkIfAtBottom = () => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    setIsAtBottom(scrollHeight - scrollTop - clientHeight < 10);
  };

  useEffect(() => {
    if (isAtBottom && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [selectedGroup, isAtBottom]);

  if (!timelineGroups.length) {
    return (
      <div className="flex h-full min-h-[120px] items-center justify-center p-4 text-center text-sm text-muted-foreground">
        No SIP messages yet. Start the scenario to see the message sequence.
      </div>
    );
  }

  if (!selectedGroup) {
    return null;
  }

  const svgWidth = selectedGroup.lanes.length * LANE_WIDTH + 2 * PADDING;
  const svgHeight = HEADER_HEIGHT + selectedGroup.rows.length * MESSAGE_HEIGHT + PADDING;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-border bg-[#f5f5f7] px-3 py-1 dark:bg-[#1d1d1f]">
        <span className="text-xs font-medium">Timeline</span>
        <span className="text-xs text-muted-foreground">
          {registerGroups.length > 0
            ? `${registerGroups.length} register · ${callGroups.length} calls`
            : `${callGroups.length} calls`}
        </span>
      </div>
      <div className="min-h-0 flex flex-1">
        <div className="flex w-64 shrink-0 flex-col border-r border-border bg-[#f5f5f7] dark:bg-[#1d1d1f]">
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {registerGroups.length > 0 ? (
              <div className="px-1 py-2 text-[11px] font-semibold uppercase text-muted-foreground">
                Register
              </div>
            ) : null}
            {registerGroups.map((group) => {
              const selected = group.id === selectedGroup.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => setSelectedCallId(group.id)}
                  className={`mb-2 w-full rounded-md border px-3 py-2 text-left transition-colors ${
                    selected
                      ? 'border-primary bg-primary/[0.08]'
                      : 'border-border bg-card hover:bg-secondary'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-semibold text-foreground">{group.title}</span>
                  </div>
                  <div className="mt-1 break-all text-[10px] leading-4 text-muted-foreground">
                    {group.metaLabel}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                    <span
                      title={group.status}
                      className={`inline-flex min-w-0 max-w-[8.5rem] items-center rounded-full border px-2 py-0.5 whitespace-nowrap ${getStatusTone(group.status)}`}
                    >
                      <span className="truncate">{getStatusSummary(group.status)}</span>
                    </span>
                    <span>{group.messageCount} msgs</span>
                  </div>
                  <div className="mt-1 text-[10px] text-muted-foreground">
                    {formatTime(group.latestTimestamp)}
                  </div>
                </button>
              );
            })}
            {callGroups.length > 0 ? (
              <div className="px-1 py-2 text-[11px] font-semibold uppercase text-muted-foreground">
                Calls
              </div>
            ) : null}
            {callGroups.map((group) => {
              const selected = group.id === selectedGroup.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => setSelectedCallId(group.id)}
                  className={`mb-2 w-full rounded-md border px-3 py-2 text-left transition-colors ${
                    selected
                      ? 'border-primary bg-primary/[0.08]'
                      : 'border-border bg-card hover:bg-secondary'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-semibold text-foreground">{group.title}</span>
                  </div>
                  <div className="mt-1 break-all text-[10px] leading-4 text-muted-foreground">
                    {group.metaLabel}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                    <span
                      title={group.status}
                      className={`inline-flex min-w-0 max-w-[8.5rem] items-center rounded-full border px-2 py-0.5 whitespace-nowrap ${getStatusTone(group.status)}`}
                    >
                      <span className="truncate">{getStatusSummary(group.status)}</span>
                    </span>
                    <span>{group.messageCount} msgs</span>
                  </div>
                  <div className="mt-1 text-[10px] text-muted-foreground">
                    {formatTime(group.latestTimestamp)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex flex-1 flex-col">
          <div
            ref={scrollContainerRef}
            onScroll={checkIfAtBottom}
            data-testid="timeline-detail"
            className="min-h-0 flex-1 overflow-auto"
          >
            <svg width={svgWidth} height={svgHeight} className="bg-background">
                <defs>
                  <linearGradient id="timeline-flow-blue" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#0071e3" />
                    <stop offset="100%" stopColor="#0071e3" />
                  </linearGradient>
                  <linearGradient id="timeline-flow-red" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#b42318" />
                    <stop offset="100%" stopColor="#b42318" />
                  </linearGradient>
                  <marker
                    id="arrowhead-blue"
                    markerWidth="8"
                    markerHeight="8"
                    refX="7"
                    refY="2.5"
                    orient="auto"
                    markerUnits="strokeWidth"
                  >
                    <polygon points="0 0, 8 2.5, 0 5" fill="#0071e3" />
                  </marker>
                  <marker
                    id="arrowhead-red"
                    markerWidth="8"
                    markerHeight="8"
                    refX="7"
                    refY="2.5"
                    orient="auto"
                    markerUnits="strokeWidth"
                  >
                    <polygon points="0 0, 8 2.5, 0 5" fill="#b42318" />
                  </marker>
                </defs>

                {selectedGroup.lanes.map((lane, i) => {
                  const x = PADDING + i * LANE_WIDTH + LANE_WIDTH / 2;
                  const isPbxLane = lane.kind === 'pbx';
                  return (
                    <g key={lane.id}>
                      <rect
                        x={x - 34}
                        y={7}
                        width={68}
                        height={18}
                        rx={9}
                        fill={isPbxLane ? '#fafafc' : lane.kind === 'peer' ? '#ededf2' : '#f5f5f7'}
                        stroke={isPbxLane ? '#d2d2d7' : lane.kind === 'peer' ? '#c7c7cc' : '#d2d2d7'}
                      />
                      <text
                        x={x}
                        y={16}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        className={
                          isPbxLane
                            ? 'fill-[#1d1d1f] text-xs font-semibold'
                            : lane.kind === 'peer'
                              ? 'fill-[#424245] text-xs font-medium'
                              : 'fill-[#6e6e73] text-xs font-medium'
                        }
                      >
                        {lane.label}
                      </text>
                      <line
                        x1={x}
                        y1={HEADER_HEIGHT}
                        x2={x}
                        y2={svgHeight - PADDING}
                        stroke={isPbxLane ? '#6e6e73' : '#a1a1a6'}
                        strokeWidth={isPbxLane ? 1.4 : 1}
                        strokeDasharray={isPbxLane ? '6,4' : '4,4'}
                        opacity={isPbxLane ? 0.8 : 0.7}
                      />
                    </g>
                  );
                })}

                {selectedGroup.rows.map((row, i) => {
                  const detail = row.sent?.sipMessage || row.received?.sipMessage;
                  if (!detail) {
                    return null;
                  }
                  const isRegisterAuthChallenge =
                    selectedGroup.kind === 'register' && isRegisterAuthChallengeRow(selectedGroup.rows, i);

                  const { fromLaneId, toLaneId } = resolveRowLaneIds(row, selectedGroup.lanes);
                  const fromIndex = fromLaneId
                    ? selectedGroup.lanes.findIndex((lane) => lane.id === fromLaneId)
                    : -1;
                  const toIndex = toLaneId
                    ? selectedGroup.lanes.findIndex((lane) => lane.id === toLaneId)
                    : -1;
                  if (fromIndex === -1 || toIndex === -1) {
                    return null;
                  }

                  const y = HEADER_HEIGHT + i * MESSAGE_HEIGHT + MESSAGE_HEIGHT / 2;
                  const pbxIndex = selectedGroup.lanes.findIndex((lane) => lane.id === PBX_LANE_ID);
                  const pbxX = pbxIndex === -1 ? null : getLaneX(pbxIndex);
                  const { stroke, marker } = getRowColor(detail, isRegisterAuthChallenge);
                  const fromX = getLaneX(fromIndex);
                  const toX = getLaneX(toIndex);
                  const labelX = (fromX + toX) / 2;
                  const linePath =
                    pbxX !== null && Math.min(fromX, toX) < pbxX && Math.max(fromX, toX) > pbxX
                      ? `M ${fromX} ${y} L ${pbxX} ${y} L ${toX} ${y}`
                      : `M ${fromX} ${y} L ${toX} ${y}`;

                  return (
                    <g
                      key={row.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`${row.label} raw SIP message`}
                      className="cursor-pointer"
                      onClick={() => setSelectedRowId(row.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedRowId(row.id);
                        }
                      }}
                    >
                      <title>Raw SIP message</title>
                      <text
                        x={TIMESTAMP_X}
                        y={y}
                        textAnchor="start"
                        dominantBaseline="middle"
                        className="fill-muted-foreground text-[10px]"
                      >
                        {formatTime(row.timestamp)}
                      </text>

                      <path
                        d={linePath}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={1.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={0.45}
                      />
                      <path
                        d={linePath}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={1.9}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        markerEnd={marker}
                      />

                      <text
                        x={labelX}
                        y={y - (row.meta ? 7 : 2)}
                        textAnchor="middle"
                        className="fill-foreground text-[10px] font-semibold"
                      >
                        {row.label}
                      </text>
                      {row.meta ? (
                        <text
                          x={labelX}
                          y={y + 5}
                          textAnchor="middle"
                          className="fill-muted-foreground text-[8px]"
                        >
                          {row.meta}
                        </text>
                      ) : null}
                    </g>
                  );
                })}
              </svg>
          </div>
          {selectedRawRow ? (
            <div className="max-h-64 shrink-0 overflow-auto border-t border-border bg-[#fafafc] p-3 dark:bg-[#161617]">
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-foreground">Raw SIP Message</span>
                <span className="text-[10px] text-muted-foreground">
                  {formatTime(selectedRawRow.timestamp)}
                </span>
              </div>
              <div className="space-y-3">
                {getRowLogs(selectedRawRow).map((log) => (
                  <section key={log.id} className="rounded-md border border-border bg-background">
                    <div className="border-b border-border px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground">
                      {formatRawLogTitle(log)}
                    </div>
                    {log.sipMessage?.raw ? (
                      <pre className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-5 text-foreground">
                        {log.sipMessage.raw}
                      </pre>
                    ) : (
                      <div className="px-3 py-2 text-xs text-muted-foreground">Raw SIP unavailable</div>
                    )}
                  </section>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
