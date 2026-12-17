import { getEffectiveCallId, type TimelineGroup, type TimelineRow } from './execution-timeline-model';

function linkedLegs(dialogs: TimelineGroup['dialogs']) {
  const peers = new Map<string, string | null>();
  for (const { ids } of dialogs ?? []) {
    if (ids.length === 1) continue;
    for (const id of ids) {
      const peer = id === ids[0] ? ids[1] : ids[0];
      peers.set(id, ids.length === 2 && !peers.has(id) ? peer : null);
    }
  }
  return peers;
}

type Transmission = { index: number; transaction: string; branch?: string };

export function findPbxHopSources(group: TimelineGroup) {
  const { rows, lanes } = group;
  const sources = new Map<number, number>();
  if (group.kind !== 'pbx' || lanes.length !== 3 || lanes[1].kind !== 'pbx') return sources;

  const peers = linkedLegs(group.dialogs);
  const pending = new Map<string, Transmission | null>();
  const requests = new Map<string, Transmission>();
  const seen = new Set<string>();

  function observe(row: TimelineRow, index: number) {
    const log = row.log;
    const sip = log.sipMessage!;
    const { method, cseq, branch } = sip;
    const code = sip.responseCode ?? 0;
    if (!method || method === 'REGISTER' || cseq == null || code === 100) return;
    const response = Boolean(code);
    if (sip.messageType && (sip.messageType === 'response') !== response) return;
    const id = getEffectiveCallId(log);
    if (!id) return;
    const peer = peers.get(id);
    if (peer === null) return;

    const sent = sip.direction === 'sent';
    const left = log.instanceId === lanes[0].id;
    const outgoingRequest = sent !== response;
    const requestMethod = method === 'ACK' || method === 'CANCEL' ? 'INVITE' : method;
    const transaction = `${left}:${outgoingRequest}:${requestMethod}:${cseq}:${id}`;
    const followsRequest = response || method !== requestMethod;
    const request = followsRequest ? requests.get(transaction) : undefined;
    const signal = `${method}:${Boolean(row.reInvite)}`;
    if (!sent && code >= 200 && !request) {
      const original = `${left}:0:${signal}:${peer ? `leg:${id}` : `${cseq}:${id}`}`;
      if (pending.get(original)?.transaction === transaction) pending.delete(original);
    }
    if (code === 401 || code === 407 || (peer && followsRequest && !request)) return;
    if (response && request?.branch && branch && request.branch !== branch) return;

    const leftToRight = left === sent;
    const route = !peer ? `${cseq}:${id}` : request ? `tx:${request.index}` : `leg:${sent ? id : peer}`;
    const key = `${leftToRight}:${code}:${signal}:${route}`;
    const observation = `${code}:${signal}:${transaction}`;
    if (seen.has(observation)) {
      if (sent) pending.delete(key);
      return;
    }
    seen.add(observation);
    if (sent) {
      pending.set(key, pending.has(key) ? null : { index, transaction, branch });
      return;
    }

    const source = pending.get(key);
    if (!source) return;
    pending.delete(key);
    if (!followsRequest) {
      requests.set(source.transaction, source);
      requests.set(transaction, { index: source.index, transaction, branch });
    }
    sources.set(index, source.index);
  }

  rows.forEach(observe);
  return sources;
}
