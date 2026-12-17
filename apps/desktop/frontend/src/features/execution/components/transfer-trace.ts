import { trafficKey } from '../lib/rtp-traffic';
import type { SIPMessageDetail } from '../types/execution';
import { filterPbxFlow, type TimelineGroup, type TimelineRow } from './execution-timeline-model';

export type TraceAnchor = { groupId: string; callId: string; filter: string };
type Evidence = { row: TimelineRow; fields: string[] };
type Link = { from: string; to?: string; reason: string; kind: 'explicit' | 'suggested' | 'ambiguous' | 'missing' | 'invalid'; candidates?: string[] };
type Index = Map<string, Map<string, TimelineRow>>;
type Call = { id: string; first: TimelineRow; dialogs: Set<string>; legs: Map<string, TimelineRow[]> };

export interface TransferTrace {
  group: TimelineGroup;
  calls: Map<string, Call>;
  visible: Call[];
  ids: Set<string>;
  events: Evidence[];
  links: Link[];
}

function indexRow(index: Index, key: string | undefined, id: string, row: TimelineRow) {
  if (!key) return;
  let matches = index.get(key);
  if (!matches) index.set(key, matches = new Map());
  if (!matches.has(id)) matches.set(id, row);
}

function pair(a: string, b: string) {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

function isTransferUser(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._!~*'()+#-]{1,128}$/.test(value);
}

function addresses(sip: SIPMessageDetail, key: 'diversion' | 'historyInfo' | 'assertedIdentity', legacy: string) {
  const previous = sip.routingHeaders?.[legacy];
  const list = sip[key] ?? (previous?.malformed ? undefined : previous?.values);
  return Array.isArray(list) && list.length <= 32 && list.every(isTransferUser) ? list : [];
}

function sessionUUID(value: unknown) {
  if (typeof value === 'string' && /^[a-f0-9]{32}$/i.test(value) && !/^0+$/.test(value)) return value.toLowerCase();
}

function rowsInScope(group: TimelineGroup, calls: TimelineGroup[]) {
  if (group.kind === 'pbx') return group.rows;
  const scope = group.rows[0]?.log.sipMessage;
  return calls.filter(call => {
    const first = call.rows[0]?.log.sipMessage;
    return call.kind === 'call' && first?.routeKind === scope?.routeKind && first?.pbxId === scope?.pbxId &&
      first?.pool === scope?.pool;
  }).flatMap(call => call.rows).sort((a, b) => (a.timestampMicros ?? a.timestamp * 1000) - (b.timestampMicros ?? b.timestamp * 1000) ||
    (a.log.sequence ?? 0) - (b.log.sequence ?? 0));
}

export function buildTransferTrace(anchor: TraceAnchor, flows: TimelineGroup[], groups: TimelineGroup[]): TransferTrace | undefined {
  const scope = flows.find(group => group.id === anchor.groupId) ?? groups.find(group => group.id === anchor.groupId);
  if (!scope) return;
  const rows = rowsInScope(scope, groups);
  const calls = new Map<string, Call>();
  const events: Evidence[] = [];
  const links: Link[] = [];
  const neighbors = new Map<string, Set<string>>();
  const sessions: Index = new Map();
  const participants: Index = new Map();
  const targets: Index = new Map();
  const callers: Index = new Map();
  const referrals: Index = new Map();
  const invites: Index = new Map();
  const dialogRoot = new Map<string, string>();
  const seen = new Set<string>();

  function link(kind: Link['kind'], reason: string, from: string, to?: string, candidates?: string[]) {
    if (from === to) return;
    const key = `${kind}\0${reason}\0${to ? pair(from, to) : from}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ kind, reason, from, to, candidates });
    if (kind !== 'explicit' || !to) return;
    for (const [a, b] of [[from, to], [to, from]]) {
      const related = neighbors.get(a);
      if (related) related.add(b);
      else neighbors.set(a, new Set([b]));
    }
  }

  for (const { ids } of scope.dialogs ?? []) {
    for (const id of ids) {
      dialogRoot.set(id, ids[0]);
      if (id !== ids[0]) link('explicit', 'X-TeleFlow-Correlation-ID', ids[0], id);
    }
  }

  function suggest(reason: string, id: string, matches?: Map<string, TimelineRow>) {
    if (!matches) return;
    const count = matches.size - Number(matches.has(id));
    if (count > 1) link('ambiguous', reason, id);
    else if (count === 1) {
      for (const candidate of matches.keys()) if (candidate !== id) link('suggested', reason, id, candidate);
    }
  }

  for (const row of rows) {
    const sip = row.log.sipMessage!;
    const id = sip.callId?.trim();
    if (!id || sip.method === 'REGISTER') continue;
    let call = calls.get(id);
    if (!call) {
      call = { id, first: row, dialogs: new Set(), legs: new Map() };
      calls.set(id, call);
    }
    const key = trafficKey(row.log.instanceId, id);
    const leg = call.legs.get(key);
    if (leg) leg.push(row); else call.legs.set(key, [row]);
    if (sip.fromTag && sip.toTag) call.dialogs.add(pair(sip.fromTag, sip.toTag));

    const fields: string[] = [];
    const request = !sip.responseCode && sip.messageType !== 'response';
    const refer = request && sip.method === 'REFER';
    const initial = request && sip.method === 'INVITE' && !sip.inDialog && !sip.toTag;
    const diversion = addresses(sip, 'diversion', 'DIVERSION');
    const history = addresses(sip, 'historyInfo', 'HISTORY-INFO');
    const identity = addresses(sip, 'assertedIdentity', 'P-ASSERTED-IDENTITY');
    const referrer = isTransferUser(sip.referredBy) ? sip.referredBy : undefined;
    const target = isTransferUser(sip.referTarget) ? sip.referTarget : undefined;
    if (refer && target) fields.push(`Refer-To: ${target}`);
    if (referrer) fields.push(`Referred-By: ${referrer}`);
    if (diversion.length) fields.push(`Diversion: ${diversion.join(' → ')}`);
    if (history.length) fields.push(`History-Info: ${history.join(' → ')}`);
    if (identity.length) fields.push(`P-Asserted-Identity: ${identity.join(', ')}`);
    if (sip.method === 'NOTIFY' && sip.referStatus) fields.push(`REFER ${sip.referStatus}${sip.referEventId != null ? ` · CSeq ${sip.referEventId}` : ''}`);
    if ((refer || initial) && (sip.replacesCallId || sip.replacesInvalid)) {
      const other = sip.replacesCallId;
      const dialog = other ? calls.get(other) : undefined;
      fields.push(other ? `Replaces: ${other}` : 'Replaces');
      if (sip.replacesInvalid || !other || !sip.replacesFromTag || !sip.replacesToTag || id === other) {
        link('invalid', 'Replaces', id);
      } else if (!dialog?.dialogs.size) {
        link('missing', 'Replaces', id, other);
      } else if (dialog.dialogs.has(pair(sip.replacesFromTag, sip.replacesToTag))) {
        link('explicit', 'Replaces', id, other);
      } else link('invalid', 'Replaces', id, other);
    }
    const local = sessionUUID(sip.sessionId);
    const remote = sessionUUID(sip.sessionRemoteId);
    if (local && (!sip.sessionRemoteId || remote && local !== remote)) {
      fields.push(`Session-ID: ${local}${remote ? `;remote=${remote}` : ''}`);
      if (remote) indexRow(sessions, pair(local, remote), id, row);
      indexRow(participants, local, id, row);
      indexRow(participants, remote, id, row);
    }
    if (refer) indexRow(referrals, sip.transferToken, id, row);
    if (initial) {
      indexRow(invites, sip.correlationToken, dialogRoot.get(id) ?? id, row);
      if (referrer) suggest('Referred-By', id, targets.get(referrer));
      for (const user of identity) suggest('P-Asserted-Identity', id, callers.get(user));
      for (const user of identity) indexRow(callers, user, id, row);
      indexRow(callers, sip.from, id, row);
      for (const user of diversion) if (user !== sip.to) suggest('Diversion', id, targets.get(user));
      for (const user of history) if (user !== sip.to) suggest('History-Info', id, targets.get(user));
      indexRow(targets, sip.to, id, row);
    }
    if (fields.length || sip.method === 'REFER') events.push({ row, fields });
  }
  if (!calls.has(anchor.callId)) return;

  for (const [token, sources] of referrals) {
    const reason = 'REFER · X-TeleFlow-Correlation-ID';
    const matches = invites.get(token);
    if (!matches) {
      for (const id of sources.keys()) link('missing', reason, id);
    } else if (sources.size !== 1 || matches.size !== 1) {
      const origins = [...sources.keys()];
      const destinations = [...matches.keys()];
      for (const id of origins) link('ambiguous', reason, id, undefined, destinations);
      for (const id of destinations) link('ambiguous', reason, id, undefined, origins);
    } else {
      const [id, row] = sources.entries().next().value!;
      const [peer, invite] = matches.entries().next().value!;
      const ordered = (row.timestampMicros ?? row.timestamp * 1000) <= (invite.timestampMicros ?? invite.timestamp * 1000);
      link(ordered ? 'explicit' : 'invalid', reason, id, peer);
    }
  }
  for (const matches of sessions.values()) {
    if (matches.size === 2) {
      const [a, b] = matches.keys();
      link('explicit', 'Session-ID', a, b);
    } else if (matches.size > 2) {
      for (const id of matches.keys()) link('ambiguous', 'Session-ID', id);
    }
  }
  for (const matches of participants.values()) {
    if (matches.size > 1) for (const id of matches.keys()) suggest('Session-ID', id, matches);
  }
  for (const { row } of events) {
    const sip = row.log.sipMessage!;
    if (sip.method !== 'REFER' || !sip.referTarget || sip.responseCode || sip.transferToken || sip.replacesCallId || sip.replacesInvalid) continue;
    const id = sip.callId!.trim();
    const candidates = targets.get(sip.referTarget);
    const matches: string[] = [];
    for (const [peer, invite] of candidates ?? []) {
      if (id === peer || (row.timestampMicros ?? row.timestamp * 1000) > (invite.timestampMicros ?? invite.timestamp * 1000)) continue;
      const by = invite.log.sipMessage?.referredBy;
      if (by && by !== (sip.referredBy || sip.from)) continue;
      matches.push(peer);
    }
    if (matches.length > 1) link('ambiguous', 'Refer-To', id, undefined, matches);
    else if (matches.length) link('suggested', 'Refer-To', id, matches[0]);
    else link('missing', 'Refer-To', id);
  }

  const ids = new Set([anchor.callId]);
  for (const id of ids) for (const other of neighbors.get(id) ?? []) ids.add(other);
  const visible = [...calls.values()].filter(call => ids.has(call.id));
  const group = scope.kind === 'pbx' ? filterPbxFlow(scope, ids) : groups.find(call => call.id === anchor.callId);
  if (!group) return;
  return {
    group, calls, visible, ids,
    events: events.filter(({ row }) => ids.has(row.log.sipMessage!.callId!.trim())),
    links: links.filter(({ kind, from, to }) => {
      if (kind === 'suggested' && to) return ids.has(from) !== ids.has(to);
      return ids.has(from) || kind === 'explicit' && !!to && ids.has(to);
    }),
  };
}
