import { getEffectiveCallId } from '@/features/execution/components/execution-timeline-model';
import { redactSip } from '@/features/execution/lib/redact-sip';
import type { ActionLog, SIPMessageDetail } from '@/features/execution/types/execution';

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
