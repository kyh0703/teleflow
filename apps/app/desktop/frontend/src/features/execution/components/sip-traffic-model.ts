import { getEffectiveCallId } from '@/features/execution/components/execution-timeline-model';
import { redactSip } from '@/features/execution/lib/redact-sip';
import type {
  ActionLog, InstanceExecutionState, NodeExecutionState, NodeExecutionStatus, SIPMessageDetail,
} from '@/features/execution/types/execution';

type Volume = { sent: number; received: number };
type WireLog = ActionLog & { sipMessage: SIPMessageDetail };
type Dialog = Volume & { callId: string | null; latest: WireLog };

export interface Traffic {
  streams: ActionLog[][];
  volume: Volume;
  peak: number;
  earliest?: number;
  total: number;
  callIds: number;
  distribution: [string, Volume][];
  dialogs: Dialog[];
}

function isWireMessage(log: ActionLog): log is WireLog {
  return Boolean(log.sipMessage && (log.source !== 'action' || log.sipMessage.raw));
}

function signal(log: ActionLog) {
  const sip = log.sipMessage;
  if (sip?.responseCode) return String(sip.responseCode);
  if (sip?.messageType === 'response') return '';
  const method = sip?.method?.trim() || log.message.match(/^(?:SIP\s+)?(?:sent|received|recv)\s+([a-z][a-z0-9-]*)\b/i)?.[1];
  return method ? redactSip(method.toUpperCase()) : '';
}

export function messageLabel(log: ActionLog) {
  const sip = log.sipMessage;
  let label = signal(log);
  if (sip?.responseCode && sip.reasonPhrase) label += ` ${sip.reasonPhrase}`;
  return redactSip(label);
}

function traceOrder(a: ActionLog, b: ActionLog) {
  if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
  return a.sequence != null && b.sequence != null ? a.sequence - b.sequence : 0;
}

export function summarizeTraffic(registers: ActionLog[], calls: ActionLog[], combined: ActionLog[]): Traffic {
  const streams = registers.length || calls.length ? [registers, calls] : [combined];
  const volume: Volume = { sent: 0, received: 0 };
  const signals = new Map<string, Volume>();
  const dialogs = new Map<string | null, Dialog>();
  let peak = 0;
  let earliest: number | undefined;
  for (const stream of streams) {
    for (const log of stream) {
      if (!isWireMessage(log)) continue;
      const direction = log.sipMessage.direction;
      volume[direction]++;
      earliest = Math.min(earliest ?? log.timestamp, log.timestamp);
      const name = signal(log);
      let bucket = signals.get(name);
      if (!bucket) {
        bucket = { sent: 0, received: 0 };
        signals.set(name, bucket);
      }
      bucket[direction]++;
      peak = Math.max(peak, bucket.sent + bucket.received);

      const callId = getEffectiveCallId(log);
      let dialog = dialogs.get(callId);
      if (!dialog) {
        dialog = { callId, sent: 0, received: 0, latest: log };
        dialogs.set(callId, dialog);
      } else if (traceOrder(dialog.latest, log) <= 0) {
        dialog.latest = log;
      }
      dialog[direction]++;
    }
  }
  return {
    streams, volume, peak, earliest,
    total: volume.sent + volume.received,
    callIds: dialogs.size - Number(dialogs.has(null)),
    distribution: [...signals].sort(([, a], [, b]) => b.sent + b.received - a.sent - a.received),
    dialogs: [...dialogs.values()].sort((a, b) => traceOrder(b.latest, a.latest)),
  };
}

export function dialogsWithSignal(traffic: Traffic, name: string) {
  if (!name) return traffic.dialogs;
  const matches = new Set<string | null>();
  for (const stream of traffic.streams) {
    for (const log of stream) {
      if (isWireMessage(log) && signal(log) === name) matches.add(getEffectiveCallId(log));
    }
  }
  return traffic.dialogs.filter(({ callId }) => matches.has(callId));
}

export function dialogMessages(streams: ActionLog[][], callId: string | null) {
  const messages: WireLog[] = [];
  for (const stream of streams) {
    for (const log of stream) {
      if (isWireMessage(log) && getEffectiveCallId(log) === callId) messages.push(log);
    }
  }
  return messages.sort(traceOrder);
}

type Step = {
  id: string;
  registration: boolean;
  state: NodeExecutionState | InstanceExecutionState;
  title: string;
  detail: string;
};

const priority: Record<NodeExecutionStatus, number> = { failed: 0, running: 1, pending: 2, completed: 3 };

export interface Progress {
  steps: Step[];
  counts: Record<NodeExecutionStatus, number>;
  errors: number;
}

export function summarizeSteps(
  nodes: Record<string, NodeExecutionState>, instances: Record<string, InstanceExecutionState>, logs: ActionLog[],
): Progress {
  const labels = new Map<string, string>();
  const activity = new Map<string, ActionLog>();
  let errors = 0;
  for (const log of logs) {
    if (log.level === 'error') errors++;
    if (log.instanceLabel) labels.set(log.instanceId, log.instanceLabel);
    const node = nodes[log.nodeId];
    if (!node || (node.startedAt != null && log.timestamp < node.startedAt)) continue;
    const previous = activity.get(log.nodeId);
    if (node.status === 'failed' && previous?.level === 'error' && log.level !== 'error') continue;
    if (previous?.source === 'action' && log.source !== 'action' && log.level !== 'error') continue;
    activity.set(log.nodeId, log);
  }

  const counts = { failed: 0, running: 0, pending: 0, completed: 0 };
  const steps: Step[] = [];
  for (const state of Object.values(nodes)) {
    const id = state.nodeId;
    const log = activity.get(id);
    const instance = log && (log.instanceLabel || labels.get(log.instanceId) || log.instanceId);
    const title = log?.source === 'sip' ? messageLabel(log) : log?.message.trim();
    const detail = [instance, title && id].filter(Boolean).join(' · ');
    steps.push({ id, registration: false, state, title: redactSip(title || id), detail: redactSip(detail) });
    counts[state.status]++;
  }
  for (const state of Object.values(instances)) {
    const id = state.instanceId;
    const label = labels.get(id);
    steps.push({ id, registration: true, state, title: `REGISTER · ${redactSip(label || id)}`, detail: label ? redactSip(id) : '' });
    counts[state.status]++;
  }
  steps.sort(({ state: a }, { state: b }) =>
    priority[a.status] - priority[b.status] || (b.completedAt ?? b.startedAt ?? 0) - (a.completedAt ?? a.startedAt ?? 0)
  );
  return { steps, counts, errors };
}
