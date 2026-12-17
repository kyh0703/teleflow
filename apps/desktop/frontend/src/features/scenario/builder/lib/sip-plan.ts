import type { Edge, Node } from '@xyflow/react';
import type { LogEvent } from '@/features/logs/api';
import { getPbxPort, getPbxWebSocketPath, SIP_TRANSPORTS } from '@/features/settings/pbx-profile';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import {
  DEFAULT_CALL_ID,
  isPhoneNodeType,
  isPhonePoolNodeType,
  isPoolNodeType,
  isRoleTemplate,
  isStartSourceNodeType,
  isWebSocketServer,
} from '../types/scenario';
import { getCanonicalCommandName } from './command-number';
import { normalizeEventName } from './event-label';
import { resolvePbxProfile } from './pbx-snapshot';
import { normalizeRoleTemplates } from './role-template';

type Direction = 'sent' | 'received';
type Method = 'REGISTER' | 'INVITE' | 'ACK' | 'BYE' | 'CANCEL' | 'REFER' | 'INFO';

export interface SipStep {
  direction: Direction;
  method: Method;
  code?: number;
  offer?: 'hold' | 'resume' | 'reInvite';
}

export interface SipLeg {
  id: string;
  pairedWith?: string;
  instanceId: string;
  kind: 'registration' | 'call' | 'refer';
  route: 'pbx' | 'direct' | 'handset';
  transport?: string;
  local: string;
  peer: string;
  pool: boolean;
  alternative: boolean;
  incoming: boolean;
  steps: SipStep[];
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function dialNumber(value: unknown) {
  const candidate = text(value);
  return /^[0-9A-Za-z+*#._-]+$/.test(candidate) ? candidate : '';
}

interface Endpoint {
  node: Node;
  phone: boolean;
  register: boolean;
  route: SipLeg['route'];
  transport?: string;
  address: string;
  registrar?: string;
}

function endpoint(node: Node, profiles: readonly PbxInstanceSettings[]): Endpoint {
  const { data, type } = node;
  if (isRoleTemplate(type, data)) return { node, phone: true, register: false, route: 'pbx', address: '' };
  const profile = resolvePbxProfile(data, profiles);
  const host = profile?.host.trim() || text(data.pbxHost);
  const protocol = profile?.transport || text(data.pbxTransport).toUpperCase() || 'UDP';
  const transport = SIP_TRANSPORTS.find((value) => value === protocol);
  const phone = isPhoneNodeType(type) || isPhonePoolNodeType(type);
  const handset = isWebSocketServer(data);
  const register = !handset && phone && (type === 'phone' || data.register !== false);
  const route: SipLeg['route'] = handset
    ? 'handset'
    : register || host || data.pbxInstanceId || data.serverId
      ? 'pbx'
      : 'direct';
  const port = getPbxPort(profile?.port || text(data.pbxPort), transport);
  const address = `${transport}:${host}:${port}`;
  const path = getPbxWebSocketPath(profile ? profile.wsPath : text(data.wsPath), protocol);
  const registrar = host && transport ? `${address.toLowerCase()}${path ?? ''}` : undefined;
  return { node, phone, register, route, transport, address, registrar };
}

function directPeers(endpoints: Endpoint[]) {
  const listeners = new Map<string, string>();
  const peers = new Map<string, string>();
  for (const {
    node: { id, data },
    register,
    route,
    transport,
  } of endpoints) {
    const ip = text(data.localIp);
    if (!register && route !== 'handset' && data.useCustomLocalEndpoint && /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(ip)) {
      listeners.set(`${transport}:${ip}:${Number(data.localPort)}`, id);
    }
  }
  for (const { node, register, route, address } of endpoints) {
    if (register || route === 'handset') continue;
    const peer = text(node.data.loopbackPeerId) || listeners.get(address);
    if (peer && peer !== node.id) peers.set(node.id, peer);
  }
  return peers;
}

function opposite(direction: Direction) {
  return direction === 'sent' ? 'received' : 'sent';
}

function exchange(steps: SipStep[], direction: Direction, method: Method) {
  steps.push({ direction, method }, { direction: opposite(direction), method, code: 200 });
}

function finalInvite(steps: SipStep[], direction: Direction, code: number) {
  steps.push({ direction, method: 'INVITE', code }, { direction: opposite(direction), method: 'ACK' });
}

type Dialog = { leg: SipLeg; answered: boolean; path: Edge };

function continueDialog(leg: SipLeg, answered: boolean, action: string, data: Node['data']) {
  const { incoming, steps } = leg;
  if (!answered) {
    if (incoming && action === 'Ringing') {
      steps.push({ direction: 'sent', method: 'INVITE', code: data.builtinAudio || text(data.filePath) ? 183 : 180 });
      return 'pending';
    }
    if (!incoming && action === 'Alerted') {
      if (data.requireRinging === true) steps.push({ direction: 'received', method: 'INVITE', code: 180 });
      return 'pending';
    }
    if (action === (incoming ? 'Answer' : 'Connected')) {
      finalInvite(steps, incoming ? 'sent' : 'received', 200);
      return 'answered';
    }
    if (incoming ? action === 'Disconnected' && data.requireCancel === true : action === 'Cancel') {
      const direction = incoming ? 'received' : 'sent';
      exchange(steps, direction, 'CANCEL');
      finalInvite(steps, opposite(direction), 487);
      return 'ended';
    }
    const code = incoming
      ? action === 'Release'
        ? 480
        : action === 'Reject' && data.responseCode
      : action === 'Disconnected' && data.expectedRejectCode;
    if (typeof code === 'number' && Number.isInteger(code) && code >= 400 && code <= 699) {
      finalInvite(steps, incoming ? 'sent' : 'received', code);
      return 'ended';
    }
    return 'unknown';
  }
  switch (action) {
    case 'Connected':
      break;
    case 'Release':
    case 'Disconnected':
    case 'PlayAudio':
      exchange(steps, action === 'Release' ? 'sent' : 'received', 'BYE');
      return 'ended';
    case 'ReInviteReceived':
      steps.push({ direction: 'received', method: 'INVITE', offer: 'reInvite' });
      finalInvite(steps, 'sent', 200);
      break;
    case 'Hold':
    case 'Held':
    case 'Retrieve':
    case 'Retrieved': {
      const direction = action === 'Hold' || action === 'Retrieve' ? 'sent' : 'received';
      steps.push({ direction, method: 'INVITE', offer: action === 'Hold' || action === 'Held' ? 'hold' : 'resume' });
      finalInvite(steps, opposite(direction), 200);
      break;
    }
    case 'SendDTMF':
    case 'DtmfReceived':
      if (data.dtmfMode === 'sip-info') exchange(steps, action === 'SendDTMF' ? 'sent' : 'received', 'INFO');
      break;
    case 'BlindTransfer':
    case 'MuteTransfer':
      steps.push({ direction: 'sent', method: 'REFER' });
      return 'ended';
    case 'Transferred':
      return 'ended';
    default:
      return 'unknown';
  }
  return 'answered';
}

function isFailure(edge: Edge) {
  return edge.sourceHandle === 'failure' || edge.data?.branchType === 'failure';
}

function pairCalls(legs: SipLeg[], endpoints: Endpoint[]) {
  const registrars = new Map(endpoints.map((e) => [e.node.id, e.registrar]));
  const routes = new Map<string, { incoming: SipLeg[]; outgoing: SipLeg[] }>();
  for (const leg of legs) {
    if (leg.route !== 'pbx' || leg.kind !== 'call' || leg.pool || leg.alternative || !leg.local) continue;
    const registrar = registrars.get(leg.instanceId);
    const destination = leg.incoming ? leg.local : leg.peer;
    if (!registrar || !destination) continue;
    const key = JSON.stringify([registrar, destination]);
    const group = routes.get(key) ?? { incoming: [], outgoing: [] };
    if (leg.incoming) group.incoming.push(leg);
    else group.outgoing.push(leg);
    routes.set(key, group);
  }
  for (const { incoming, outgoing } of routes.values()) {
    for (const caller of outgoing) {
      const candidates = incoming.filter(
        (callee) => callee.instanceId !== caller.instanceId && (!callee.peer || callee.peer === caller.local),
      );
      if (candidates.length !== 1) continue;
      const receiver = candidates[0];
      if (
        outgoing.some(
          (other) =>
            other !== caller &&
            other.instanceId !== receiver.instanceId &&
            (!receiver.peer || other.local === receiver.peer),
        )
      )
        continue;
      caller.pairedWith = receiver.id;
      receiver.pairedWith = caller.id;
    }
  }
}

export function buildSipPlan(input: Node[], edges: Edge[], profiles: readonly PbxInstanceSettings[] = []) {
  const nodes = normalizeRoleTemplates(input, edges);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, Edge[]>();
  for (const edge of edges) {
    const next = outgoing.get(edge.source);
    if (next) next.push(edge);
    else outgoing.set(edge.source, [edge]);
  }
  const endpoints = nodes.filter((node) => isStartSourceNodeType(node.type)).map((node) => endpoint(node, profiles));
  const peers = directPeers(endpoints);
  const direct = new Set(peers.values());
  const localCallers = new Map<string, SipLeg | null>();
  const visited = new Set<string>();
  const legs: SipLeg[] = [];
  let partial = false;
  for (const { node, phone, register, route, transport } of endpoints) {
    const { data, id } = node;
    const pool = isPoolNodeType(node.type);
    const local = dialNumber(phone ? data.dn : data.ani);
    const peer = dialNumber(data.wsPeerDn);
    const handset = route === 'handset';
    if (
      (phone && !pool && !local) ||
      (handset && (!/^\d+$/.test(peer) || !/^\d+$/.test(local) || (transport !== 'WS' && transport !== 'WSS')))
    ) {
      partial = true;
      continue;
    }
    const source = { instanceId: id, route: peers.has(id) || direct.has(id) ? ('direct' as const) : route, transport, pool };
    if (register || handset) {
      const steps: SipStep[] = [];
      exchange(steps, handset ? 'received' : 'sent', 'REGISTER');
      legs.push({ ...source, id, local, peer, kind: 'registration', incoming: handset, alternative: false, steps });
    }
    const paths =
      outgoing.get(id)?.map((edge) => ({ edge, alternative: isFailure(edge), dialogs: new Map<string, Dialog>() })) ?? [];
    for (const path of paths) {
      const { dialogs, alternative } = path;
      let edge: Edge | undefined = path.edge;
      while (edge) {
        const step = byId.get(edge.target);
        if (!step || visited.has(step.id) || (step.type !== 'event' && step.type !== 'command')) {
          partial = true;
          break;
        }
        visited.add(step.id);
        const links = outgoing.get(step.id);
        edge = links?.find((link) => !isFailure(link));
        const failure = links?.find(isFailure);
        if (failure) paths.push({ edge: failure, alternative: true, dialogs: new Map(dialogs) });
        if (links && links.length > Number(!!edge) + Number(!!failure)) partial = true;
        const fields = step.data;
        const action =
          step.type === 'event' ? normalizeEventName(text(fields.event)) : getCanonicalCommandName(text(fields.command));
        if (
          action === 'Timeout' ||
          action === 'UpdateWANIP' ||
          (action === 'PlayAudio' && fields.playbackMode !== 'until_bye')
        )
          continue;
        const key = text(action === 'MuteTransfer' ? fields.primaryCallId : fields.callId) || DEFAULT_CALL_ID;
        const refer = action === 'ReferCall' || action === 'AcceptRefer';
        if (action === 'MakeCall' || action === 'Incoming' || refer) {
          const incoming = action === 'Incoming' || action === 'AcceptRefer';
          const dialed = dialNumber(action === 'ReferCall' ? fields.referRecipient : fields.number);
          if (!refer) dialogs.delete(key);
          if (!incoming && !pool && (!dialed || (handset && dialed !== peer))) {
            partial = true;
            continue;
          }
          const caller = fields.matchMode === 'any_caller' || refer ? '' : dialed || (!phone ? local : '');
          const leg: SipLeg = {
            ...source,
            id: step.id,
            kind: refer ? 'refer' : 'call',
            incoming,
            alternative,
            local: incoming ? dialNumber(fields.calledNumber) || (phone ? local : '') : dialNumber(fields.sourceDn) || local,
            peer: handset ? peer : incoming ? caller : dialed,
            steps: [{ direction: incoming ? 'received' : 'sent', method: refer ? 'REFER' : 'INVITE' }],
          };
          legs.push(leg);
          if (!refer) dialogs.set(key, { leg, answered: false, path: path.edge });
          const receiver = peers.get(id);
          if (receiver && !incoming && !refer && !alternative) {
            localCallers.set(receiver, localCallers.has(receiver) ? null : leg);
          }
          continue;
        }
        const current = dialogs.get(key);
        if (!current) {
          partial = true;
          continue;
        }
        const fork = current.path !== path.edge;
        const leg = fork ? { ...current.leg, id: step.id, alternative, steps: [] } : current.leg;
        const state = continueDialog(leg, current.answered, action, fields);
        if (state === 'unknown') partial = true;
        if (fork && leg.steps.length) legs.push(leg);
        if (state === 'ended' || state === 'unknown') dialogs.delete(key);
        else if (fork ? leg.steps.length > 0 : current.answered !== (state === 'answered')) {
          dialogs.set(key, { leg, answered: state === 'answered', path: path.edge });
        }
      }
    }
  }
  for (const leg of legs) {
    if (leg.route !== 'direct' || !leg.incoming) continue;
    const caller = localCallers.get(leg.instanceId);
    if (!caller || leg.alternative) continue;
    if ((leg.peer && caller.local !== leg.peer) || (leg.local && caller.peer !== leg.local)) continue;
    leg.peer ||= caller.local;
    leg.local ||= caller.peer;
  }
  pairCalls(legs, endpoints);
  return { legs, partial: partial || nodes.some((node) => !isStartSourceNodeType(node.type) && !visited.has(node.id)) };
}

type Phase = 'initial'|'challenge'|'repeated'|'challengeAck'|'retry'|'interval'|'intervalRetry'|'forbidden'|'refresh'|'registered'|'renewed'|'unregister'|'unregisterRetry'|'removed'|'retransmit';
export interface SipObservation {
  sequence: number;
  cseq: number;
  code?: number;
  phase?: Phase;
  minExpires?: number;
}
type ObservedStep = {step:SipStep;actual:SipObservation};
export interface SipMatch {
  steps:(SipObservation|undefined)[];
  extra:ObservedStep[];
}

type Packet = LogEvent & {
  sipMessage: { callId: string; cseq: number; method: string; direction: Direction; responseCode?: number };
};

function isWire(event: LogEvent): event is Packet {
  const sip = event.sipMessage;
  if (
    event.kind !== 'sip' ||
    event.source !== 'sip' ||
    !Number.isSafeInteger(event.sequence) ||
    !sip ||
    !text(sip.callId) ||
    !Number.isInteger(sip.cseq) ||
    sip.cseq < 0 ||
    !text(sip.method) ||
    (sip.direction !== 'sent' && sip.direction !== 'received')
  )
    return false;
  if (sip.messageType === 'response')
    return Number.isInteger(sip.responseCode) && sip.responseCode >= 100 && sip.responseCode <= 699;
  return sip.messageType === 'request' && sip.responseCode === undefined;
}

function registrationMode({sipMessage:sip}:Packet) {
  const expires=sip.registrationExpires;
  const fallback=sip.registrationExpiresInvalid?null:expires;
  const contacts:unknown=sip.registrationContacts;
  const values=Array.isArray(contacts)&&contacts.length
    ? contacts.map(c=>!c||c.expiresInvalid?null:c.expires===undefined?fallback:c.expires)
    : [fallback];
  if(values.every(value=>value===0))return 'remove';
  if(values.some(value=>value===undefined||Number.isInteger(value)&&value>0))return 'active';
  return 'invalid';
}

function sameEndpoint(leg: SipLeg, { instanceId, sipMessage: sip }: Packet) {
  return (
    instanceId === leg.instanceId &&
    !sip.pool &&
    sip.routeKind === leg.route &&
    (!sip.transport || text(sip.transport).toUpperCase() === leg.transport)
  );
}

function opensLeg(leg: SipLeg, packet: Packet) {
  const sip = packet.sipMessage;
  if (
    sip.responseCode ||
    sip.inDialog ||
    sip.method !== leg.steps[0].method ||
    sip.direction !== leg.steps[0].direction ||
    !sameEndpoint(leg, packet)
  )
    return false;
  if (leg.kind === 'registration') return sip.to === (leg.incoming ? leg.peer : leg.local) && registrationMode(packet)==='active';
  const from = leg.incoming ? leg.peer : leg.local;
  const to = leg.incoming ? leg.local : leg.peer;
  return (!from || sip.from === from) && (!to || sip.to === to);
}

function observation(packet:Packet,phase?:Phase):SipObservation {
  const {cseq,responseCode:code,registrationMinExpires:min}=packet.sipMessage;
  return {sequence:packet.sequence,cseq,code,phase,...(code===423&&Number.isSafeInteger(min)&&min>0?{minExpires:min}:{})};
}

function observedStep(packet:Packet,method:Method,phase?:Phase):ObservedStep {
  const {direction,responseCode:code}=packet.sipMessage;
  return {step:{direction,method,code},actual:observation(packet,phase)};
}

function respondsTo(request:Packet,response:Packet) {
  const a=request.sipMessage,b=response.sipMessage;
  return response.sequence>request.sequence && a.method===b.method && a.callId===b.callId && a.cseq===b.cseq
    && a.direction!==b.direction && !!b.responseCode && (!a.branch||a.branch===b.branch);
}

function challenge(code?:number){return code===401||code===407;}

function registrationEvidence(leg:SipLeg,packets:Packet[]):SipMatch {
  const rows:ObservedStep[]=[];
  const requests=new Map<string,{packet:Packet;phase:Phase;final?:number;renewal:boolean;removing:boolean}>();
  const latest=new Map<string,string>();
  let registered=false;
  let selected:string|undefined;
  let accepted: SipObservation|undefined;
  let initial:SipObservation|undefined;
  for(const packet of packets){
    const sip=packet.sipMessage;
    if(sip.method!=='REGISTER'||!sameEndpoint(leg,packet))continue;
    const key=JSON.stringify([sip.callId,sip.cseq,sip.branch]);
    const code=sip.responseCode;
    const tx=requests.get(key);
    if(!code){
      const mode=registrationMode(packet);
      if(sip.direction!==leg.steps[0].direction||sip.to!==(leg.incoming?leg.peer:leg.local)||mode==='invalid')continue;
      if(tx){rows.push(observedStep(packet,'REGISTER','retransmit'));continue;}
      const latestKey=latest.get(sip.callId);
      const previous=latestKey ? requests.get(latestKey) : undefined;
      const removing=mode==='remove';
      const continued=previous&&previous.removing===removing&&previous.packet.sipMessage.cseq<sip.cseq;
      const retry=continued&&challenge(previous.final);
      const renewal=continued&&(retry||previous.final===423)?previous.renewal:registered;
      const phase:Phase=removing?(retry?'unregisterRetry':'unregister'):retry?'retry':continued&&previous.final===423?'intervalRetry':renewal?'refresh':'initial';
      const row=observedStep(packet,'REGISTER',phase);
      requests.set(key,{packet,phase,renewal,removing});
      latest.set(sip.callId,key);
      rows.push(row);
      if(!removing && (!initial || (continued && selected===latestKey && (retry||previous.final===423)))){
        selected=key;initial=row.actual;accepted=undefined;
      }
      continue;
    }
    if(!tx||!respondsTo(tx.packet,packet))continue;
    const duplicate=tx.final===code;
    const phase:Phase|undefined=duplicate?'retransmit':challenge(code)?
      (tx.phase==='retry'||tx.phase==='unregisterRetry'?'repeated':'challenge'):
      code===423?'interval':code===403?'forbidden':code>=200&&code<300?
        tx.removing?'removed':tx.renewal?'renewed':'registered':undefined;
    const row=observedStep(packet,'REGISTER',phase);
    rows.push(row);
    if(code<200||tx.final)continue;
    tx.final=code;
    if(code<300)registered=!tx.removing;
    if(key===selected)accepted=row.actual;
  }
  return {steps:[initial,accepted],extra:rows.filter(r=>r.actual!==initial&&r.actual!==accepted)};
}

function compareLeg(leg: SipLeg, packets: Packet[], anchor: Packet):SipMatch {
  if(leg.kind==='registration')return registrationEvidence(leg,packets);
  const trace = packets.filter(
    (packet) => packet.sipMessage.callId === anchor.sipMessage.callId && sameEndpoint(leg, packet),
  );
  const extra:ObservedStep[]=[];
  let request=anchor;
  let lastChallenge:Packet|undefined;
  let challenges=0;
  if(anchor.sipMessage.method==='INVITE'){
    for(const packet of trace){
      const sip=packet.sipMessage;
      if(lastChallenge && sip.method==='ACK'&&!sip.responseCode&&sip.cseq===request.sipMessage.cseq&&sip.direction===request.sipMessage.direction
        && (!request.sipMessage.branch||sip.branch===request.sipMessage.branch)
        && (!lastChallenge.sipMessage.toTag||lastChallenge.sipMessage.toTag===sip.toTag)){
        extra.push(observedStep(packet,'ACK','challengeAck'));
      }else if(lastChallenge && sip.cseq>request.sipMessage.cseq && opensLeg(leg,packet)){
        extra.push(observedStep(request,'INVITE',challenges===1?'initial':'retry'));
        extra.push(observedStep(lastChallenge,'INVITE',challenges===1?'challenge':'repeated'));
        request=packet;
        lastChallenge=undefined;
      }else if(respondsTo(request,packet)&&sip.responseCode && sip.responseCode>=200){
        if(!challenge(sip.responseCode))break;
        if(lastChallenge)extra.push(observedStep(packet,'INVITE','retransmit'));
        else {lastChallenge=packet;challenges++;}
      }
    }
  }
  let invite = request;
  let dialogTag = '';
  let cursor = request.sequence - 1;
  let stopped = false;
  const steps=leg.steps.map((step, index): SipObservation | undefined => {
    if (stopped) return;
    const found =
      index === 0
        ? request
        : trace.find(({ sequence, sipMessage: sip }) => {
            if (sequence <= cursor || sip.method !== step.method || sip.direction !== step.direction) return false;
            if (dialogTag) {
              const originalSide = (sip.direction === anchor.sipMessage.direction) !== !!sip.responseCode;
              if ((originalSide ? sip.toTag : sip.fromTag) !== dialogTag) return false;
            }
            if (step.code) {
              const source = step.method === 'INVITE' ? invite.sipMessage : request.sipMessage;
              if (
                !sip.responseCode ||
                source.method !== sip.method ||
                source.cseq !== sip.cseq ||
                (source.branch && source.branch !== sip.branch)
              )
                return false;
              return step.code < 200 ? sip.responseCode === step.code : sip.responseCode >= 200;
            }
            if (sip.responseCode) return false;
            if (step.method === 'ACK' || step.method === 'CANCEL') return sip.cseq === invite.sipMessage.cseq;
            if (step.offer === 'reInvite') return sip.inDialog === true;
            if (step.offer)
              return (
                sip.inDialog === true &&
                (step.offer === 'hold'
                  ? sip.audioDirection === 'sendonly' || sip.audioDirection === 'inactive'
                  : sip.audioDirection === 'sendrecv')
              );
            return step.method !== 'INFO' || sip.dtmfInfo === true;
          });
    if (!found) {
      stopped = step.code !== 180 && step.code !== 183;
      return;
    }
    cursor = found.sequence;
    const code = found.sipMessage.responseCode;
    if (code && code >= 200 && step.method === 'INVITE' && !dialogTag) dialogTag = text(found.sipMessage.toTag);
    if (!code) {
      request = found;
      if (step.method === 'INVITE') invite = found;
    }
    stopped = code !== step.code;
    return observation(found,code===403?'forbidden':challenge(code)?challenges>1?'repeated':'challenge':index===0&&challenges?'retry':undefined);
  });
  return {steps,extra};
}

export function compareSipPlan(legs: SipLeg[], events: LogEvent[]) {
  const packets = events.filter(isWire);
  const byId = new Map(legs.map((leg) => [leg.id, leg]));
  const claimed = new Set<Packet>();
  const ambiguous = new Set<Packet>();
  const anchors = legs.map((leg) => {
    if (leg.pool || leg.alternative) return;
    const caller = leg.incoming && leg.pairedWith ? byId.get(leg.pairedWith)?.local : undefined;
    let anchor: Packet | undefined;
    for (const packet of packets) {
      if (!opensLeg(leg, packet) || (caller && packet.sipMessage.from !== caller)) continue;
      if (anchor && leg.kind!=='registration' && anchor.sipMessage.callId !== packet.sipMessage.callId) return;
      anchor ??= packet;
    }
    if (!anchor) return;
    if (claimed.has(anchor)) ambiguous.add(anchor);
    claimed.add(anchor);
    return anchor;
  });
  return anchors.map((anchor, index) =>
    anchor && !ambiguous.has(anchor) ? compareLeg(legs[index], packets, anchor) : undefined,
  );
}

type SequenceRow = { leg: SipLeg; step: SipStep; actual?: SipObservation; matched: boolean; observedOnly?:boolean };

function phase(step: SipStep) {
  if (step.method === 'INVITE' && !step.offer && !step.code) return 0;
  if (step.method === 'INVITE' && step.code && step.code < 200) return 1;
  if (step.method === 'CANCEL') return 2;
  if (step.method === 'INVITE' && step.code) return 3;
  if (step.method === 'ACK') return 4;
  if (step.method === 'BYE') return 6;
  return 5;
}

export function sequenceRows(
  caller: SipLeg,
  receiver?: SipLeg,
  first?: SipMatch,
  second?: SipMatch,
  times?: ReadonlyMap<number, number>,
) {
  const rows: SequenceRow[] = [];
  function add(leg: SipLeg, index: number, matches?: SipMatch) {
    rows.push({ leg, step: leg.steps[index], actual: matches?.steps[index], matched: !!matches });
  }
  let i = 0,
    j = 0;
  while (i < caller.steps.length || (receiver && j < receiver.steps.length)) {
    const a = caller.steps[i],
      b = receiver?.steps[j];
    if (!receiver || !b) {
      add(caller, i++, first);
      continue;
    }
    if (!a) {
      add(receiver, j++, second);
      continue;
    }
    if (a.method === b.method && a.code === b.code && a.direction !== b.direction) {
      if (a.direction === 'sent') {
        add(caller, i++, first);
        add(receiver, j++, second);
      } else {
        add(receiver, j++, second);
        add(caller, i++, first);
      }
    } else if (phase(a) <= phase(b)) add(caller, i++, first);
    else add(receiver, j++, second);
  }
  const extras:SequenceRow[]=[];
  function include(leg:SipLeg,match?:SipMatch){
    for(const row of match?.extra??[]) extras.push({...row,leg,matched:true,observedOnly:true});
  }
  include(caller,first);
  if(receiver)include(receiver,second);
  if (!extras.length&&(!receiver || !first || !second)) return rows;
  rows.unshift(...extras);
  const observed = rows
    .filter((row) => row.actual)
    .sort((a, b) => {
      const x = a.actual!.sequence,
        y = b.actual!.sequence;
      const tx = times?.get(x),
        ty = times?.get(y);
      return tx != null && ty != null ? tx - ty || x - y : x - y;
    });
  let cursor = 0;
  return rows.map((row) => (row.actual ? observed[cursor++] : row));
}
