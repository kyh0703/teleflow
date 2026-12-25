import { getEffectiveCallId } from '@/features/execution/components/execution-timeline-model';
import {
  MAX_LOAD_SAMPLES,
  type PoolLoadEvent,
  type PoolLoadSample,
} from '@/features/execution/components/pool-load-monitor';
import { trafficKey, type TrafficTrack } from '@/features/execution/lib/rtp-traffic';
import type {
  ActionLog, ActionLogEvent, InstanceStateEvent, RegistrationItem, RegistrationSummary,
} from '@/features/execution/types/execution';
import { observeCalls, observeRegistrations, type ObservedCall } from './call-board-signals';

export type DeskGroup = {
  id: string;
  startDn: string;
  endDn: string;
  role?: 'uac' | 'uas';
  label?: string;
  manual?: boolean;
  managedReceiver?: boolean;
  destination?: string;
  cps?: number;
  concurrencyCall?: number;
  maxCall?: number;
  steps?: { id: string; label: string }[];
};
export type TraceLeg = { instanceId: string; registration?: boolean };
export type ShowTrace = (callId: string, quality?: boolean, leg?: TraceLeg) => void;
export type DeskEvent = { runId: string; logRunId?: string; timestamp?: number };
export type DeskLog = ActionLogEvent & DeskEvent & { scenarioCleanup?: boolean; sipCallId?: string };
export type DeskCall = Omit<ObservedCall, 'invite' | 'answer'>;
export type LineRegistration = {
  status: 'registered' | 'failed' | 'removed';
  endpoint: string;
  code?: number;
  callId?: string;
  expiresAt?: number;
};
export type DeskLine = {
  key: string;
  instanceId: string;
  dn: string;
  confirmed: boolean;
  registration?: LineRegistration;
  call?: DeskCall;
};
export type Rejection = Pick<RegistrationItem, 'dn' | 'code' | 'reason'> & { callId?: string };
export type GroupRegistrations = {
  total: number;
  confirmed: number;
  failed: number;
  done: boolean;
  rejection?: Rejection;
};
export type RegistrationResults = Readonly<Record<string, RegistrationSummary>>;
export const traceLimit = 500;

export function recordingTarget(calls: ActionLog[], tracks: Record<string, TrafficTrack>, runId?: string) {
  let archived: string | undefined;
  for (const key in tracks) {
    const track = tracks[key];
    if (track.recording !== 'ready' || !track.recordingUrl || track.recordingStartedAt == null) continue;
    archived = track.sipCallId;
    break;
  }
  if (!archived) return;
  for (let i = calls.length - 1; i >= 0; i--) {
    const log = calls[i];
    const callId = log.sipMessage?.callId;
    if (!callId) continue;
    const track = tracks[trafficKey(log.instanceId, callId)];
    if (track?.recording === 'ready' && track.recordingUrl && track.recordingStartedAt != null) return { callId };
  }
  if (runId) return { callId: archived, runId };
}

class Trace {
  private logs: ActionLog[] = [];
  private published?: ActionLog[];

  append(log: ActionLog) {
    if (this.logs.length === traceLimit) this.logs.shift();
    this.logs.push(log);
    this.published = undefined;
  }

  read() {
    return (this.published ??= this.logs.slice());
  }
}

export class DeskRun {
  private readonly lines = new Map<string, DeskLine>();
  private readonly registerRequests = new Map<string, ActionLog>();
  private readonly registerCalls = new Map<string, string>();
  private readonly rejections = new Map<string, Rejection>();
  private readonly lineByCall = new Map<string, string>();
  private readonly registers = new Trace();
  private readonly calls = new Trace();
  private readonly logs = new Trace();
  private readonly issues = new Trace();
  private readonly configured = new Map<string, number>();
  private results: RegistrationResults = {};
  private dirtyCalls = 0;
  private observed = new Map<string, ObservedCall>();
  private publishedLines?: DeskLine[];
  private publishedRegistrations?: ReadonlyMap<string, GroupRegistrations>;
  private history = new Map<string, PoolLoadSample[]>();
  private registrationStates = new Map<string, InstanceStateEvent>();
  private confirmed = 0;
  private settled = 0;
  private inboundConfirmed = 0;
  private inboundSettled = 0;
  private sent = 0;
  private received = 0;
  private allRegistered = true;
  private logSequence = 0;
  logRunId?: string;
  firstAt?: number;
  finishedAt?: number;
  started = false;

  constructor(
    readonly runId: string,
    groups: DeskGroup[],
  ) {
    for (const { id, startDn, endDn } of groups) {
      const start = Number(startDn);
      const end = Number(endDn);
      if (
        !/^\d+$/.test(startDn) ||
        !/^\d+$/.test(endDn) ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        end < start ||
        end - start >= 10000
      )
        continue;
      this.configured.set(id, end - start + 1);
      for (let value = start; value <= end; value++) {
        const dn = String(value).padStart(startDn.length, '0');
        const key = trafficKey(id, dn);
        this.lines.set(key, { key, dn, instanceId: id, confirmed: false });
      }
    }
  }

  accepts(event: DeskEvent) {
    if (event?.runId !== this.runId || (event.logRunId && this.logRunId && event.logRunId !== this.logRunId)) return false;
    this.logRunId ??= event.logRunId;
    this.firstAt ??= event.timestamp;
    return true;
  }

  registration(event: InstanceStateEvent & DeskEvent) {
    if (!this.accepts(event) || event.phase !== 'register' || !event.instanceId) return false;
    const previous = this.registrationStates.get(event.instanceId);
    if (previous && previous.timestamp > event.timestamp) return false;
    this.registrationStates = new Map(this.registrationStates).set(event.instanceId, event);
    return true;
  }

  register(results: RegistrationResults, at: number) {
    if (results === this.results) return false;
    let confirmed = 0;
    let settled = 0;
    let complete = true;
    for (const id in results) {
      const summary = results[id];
      confirmed += summary.registered;
      settled += summary.registered + summary.failed;
      complete &&= summary.done && !summary.failed && summary.registered === summary.total;
      const previous = this.results[id]?.items;
      if (summary.items === previous) continue;
      for (const dn in summary.items) {
        const item = summary.items[dn];
        if (previous?.[dn] !== item) this.settle(id, item, at);
      }
    }
    this.results = results;
    this.confirmed = confirmed;
    this.settled = settled;
    this.allRegistered = complete;
    this.publishedRegistrations = undefined;
    return true;
  }

  private settle(instanceId: string, item: RegistrationItem, at: number) {
    const line = this.line(instanceId, item.dn);
    if (!line) return;
    const registered = item.status === 'registered';
    const callId = line.registration?.callId ?? this.registerCalls.get(line.key);
    this.registerCalls.delete(line.key);
    this.lines.set(line.key, {
      ...line,
      confirmed: line.confirmed || registered,
      registration: {
        status: item.status,
        endpoint: item.registrar,
        ...(item.code > 0 && { code: item.code }),
        ...(callId && { callId }),
        ...(registered && item.expires > 0 && { expiresAt: at + item.expires * 1000 }),
      },
    });
    this.publishedLines = undefined;
    if (registered) return;
    this.rejections.set(instanceId, { dn: item.dn, code: item.code, reason: item.reason, callId });
    if (item.code !== 401 && item.code !== 407) return;
    const challenge = this.registers.read().findLast((log) =>
      log.instanceId === instanceId && log.sipMessage?.responseCode === item.code &&
      (log.sipMessage.to || log.sipMessage.from) === item.dn,
    );
    if (challenge?.level === 'info') this.issues.append(challenge);
  }

  sample(event: PoolLoadEvent & DeskEvent) {
    if (!this.accepts(event) || !event.sample?.poolId) return false;
    const { sample } = event;
    const series = this.history.get(sample.poolId) ?? [];
    const last = series.at(-1);
    if (last && (last.final || sample.elapsedMs < last.elapsedMs)) return false;
    const next = last?.elapsedMs === sample.elapsedMs ? series.slice(0, -1) : series.slice(1 - MAX_LOAD_SAMPLES);
    next.push(sample);
    this.history = new Map(this.history).set(sample.poolId, next);
    return true;
  }

  log(event: DeskLog) {
    if (!this.accepts(event)) return false;
    const sip = event.sipMessage;
    const source =
      sip && (!event.source || event.source === 'library') ? 'sip' : (event.source ?? (event.nodeId ? 'action' : 'backend'));
    const log: ActionLog = { ...event, source, id: String(++this.logSequence) };
    const wire = sip && (source === 'sip' || sip.raw);
    if (wire && sip?.pool) {
      const outbound = (sip.direction === 'sent') !== Boolean(sip.responseCode);
      const dn = sip.method === 'REGISTER' ? sip.to || sip.from : outbound ? sip.from : sip.to;
      if (dn) log.instanceLabel = dn;
    }
    this.logs.append(log);
    const code = wire ? sip?.responseCode : undefined;
    if (
      log.level === 'error' ||
      log.level === 'warning' ||
      (code && code >= 400 && code !== 401 && code !== 407 && code !== 422 && code !== 423 && code !== 487)
    ) {
      this.issues.append(log);
    }
    if (!wire || !sip) return true;
    if (sip.direction === 'sent') this.sent++;
    else this.received++;
    if (sip.method === 'REGISTER') {
      this.registers.append(log);
      this.observeRegistration(log, !!event.scenarioCleanup);
    } else {
      this.calls.append(log);
      if (++this.dirtyCalls === traceLimit) this.updateCalls();
    }
    return true;
  }

  private line(instanceId: string, dn: string): DeskLine | undefined {
    const key = trafficKey(instanceId, dn);
    const existing = this.lines.get(key);
    if (existing || this.configured.has(instanceId)) return existing;
    return { key, instanceId, dn, confirmed: false };
  }

  private observeRegistration(log: ActionLog, cleanup: boolean) {
    const sip = log.sipMessage!;
    const dn = sip.to || sip.from;
    const callId = getEffectiveCallId(log);
    if (!dn || !callId || !log.instanceId) return;
    const line = this.line(log.instanceId, dn);
    if (!line) return;
    const key = trafficKey(log.instanceId, callId);
    if (!sip.responseCode) {
      if (!line.registration) this.registerCalls.set(line.key, callId);
      this.registerRequests.set(key, log);
      if (this.registerRequests.size > traceLimit)
        this.registerRequests.delete(this.registerRequests.keys().next().value!);
      return;
    }
    const request = this.registerRequests.get(key);
    const sent = request?.sipMessage;
    if (
      !request ||
      !sent ||
      sip.responseCode < 200 ||
      sent.direction === sip.direction ||
      sent.cseq !== sip.cseq ||
      sent.branch !== sip.branch ||
      (sent.to || sent.from) !== dn
    )
      return;
    this.registerRequests.delete(key);
    const current = line.registration;
    const inbound = sent.direction === 'received';
    if (sip.responseCode === 401 || sip.responseCode === 407 || !(current || inbound)) return;
    const observed = observeRegistrations([request, log]).find((item) => item.code === sip.responseCode);
    if (!observed || observed.status === 'pending' || observed.status === 'expired') return;
    const contacts = sent.registrationContacts;
    const removed =
      observed.status === 'registered' &&
      (cleanup ||
        (contacts?.length
          ? contacts.every((contact) => (contact.expires ?? sent.registrationExpires) === 0)
          : sent.registrationExpires === 0));
    const status = removed ? 'removed' : observed.status;
    const confirmed = line.confirmed || (inbound && status === 'registered');
    if (inbound) {
      if (!current) this.inboundSettled++;
      if (confirmed && !line.confirmed) this.inboundConfirmed++;
    }
    this.lines.set(line.key, {
      ...line,
      confirmed,
      registration: {
        status,
        endpoint: current?.endpoint || observed.endpoint,
        callId,
        ...(observed.code && { code: observed.code }),
        ...(status === 'registered' && observed.expiresAt != null && { expiresAt: observed.expiresAt }),
      },
    });
    this.publishedLines = undefined;
  }

  private registrationSummary() {
    const byId = new Map<string, GroupRegistrations>();
    for (const [id, total] of this.configured) byId.set(id, { total, confirmed: 0, failed: 0, done: false });
    for (const id in this.results) {
      const { total, registered, failed, done } = this.results[id];
      byId.set(id, {
        total, confirmed: registered, failed, done, ...(failed > 0 && { rejection: this.rejections.get(id) }),
      });
    }
    return byId;
  }

  private updateCalls() {
    if (!this.dirtyCalls) return;
    this.dirtyCalls = 0;
    this.observed = observeCalls(this.calls.read()).calls;
    for (const [key, call] of this.observed) {
      const known = this.lineByCall.get(key);
      const line = known ? this.lines.get(known) : call.dn && this.line(call.instanceId, call.dn);
      if (!line) continue;
      const previous = line.call;
      if (previous && previous.callId !== call.callId) {
        if (previous.at > call.at || !call.dn) continue;
        this.lineByCall.delete(trafficKey(previous.instanceId, previous.callId));
      } else if (
        previous &&
        (previous.phase === call.phase || (!call.invite && call.endedAt == null && previous.answeredAt != null))
      )
        continue;
      const { invite, answer, ...compact } = call;
      if (previous?.callId === call.callId) {
        compact.at = previous.at;
        compact.dn ??= previous.dn;
        compact.peer ??= previous.peer;
        compact.endpoint ??= previous.endpoint;
        compact.answeredAt ??= previous.answeredAt;
      }
      this.lineByCall.set(key, line.key);
      this.lines.set(line.key, { ...line, call: compact });
      this.publishedLines = undefined;
    }
  }

  snapshot(): DeskSnapshot {
    this.updateCalls();
    return {
      lines: (this.publishedLines ??= Array.from(this.lines.values())),
      history: this.history,
      registrationStates: this.registrationStates,
      groupRegistrations: (this.publishedRegistrations ??= this.registrationSummary()),
      observed: this.observed,
      calls: this.calls.read(),
      registers: this.registers.read(),
      logs: this.logs.read(),
      issues: this.issues.read(),
      sent: this.sent,
      received: this.received,
      confirmed: this.confirmed + this.inboundConfirmed,
      registrations: this.settled + this.inboundSettled,
      allRegistered: this.allRegistered,
      logRunId: this.logRunId,
      firstAt: this.firstAt,
      finishedAt: this.finishedAt,
      started: this.started,
    };
  }
}

export interface DeskSnapshot {
  lines: DeskLine[];
  history: ReadonlyMap<string, PoolLoadSample[]>;
  registrationStates: ReadonlyMap<string, InstanceStateEvent>;
  groupRegistrations: ReadonlyMap<string, GroupRegistrations>;
  observed: ReadonlyMap<string, ObservedCall>;
  calls: ActionLog[];
  registers: ActionLog[];
  logs: ActionLog[];
  issues: ActionLog[];
  sent: number;
  received: number;
  confirmed: number;
  registrations: number;
  allRegistered: boolean;
  logRunId?: string;
  firstAt?: number;
  finishedAt?: number;
  started: boolean;
}
