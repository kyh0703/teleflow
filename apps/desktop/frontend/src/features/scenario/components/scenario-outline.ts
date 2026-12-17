import { z } from 'zod';
import type { AppLocale } from '@/lib/i18n/types';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { getPbxPort, isValidPbxAddress, SIP_TRANSPORTS } from '@/features/settings/pbx-profile';
import { pbxConnectionEn, pbxConnectionKo } from '@/features/settings/pbx-connection-messages';
import { audioSource } from '../builder/lib/audio-source-messages';
import { getCanonicalCommandName } from '../builder/lib/command-number';
import { normalizeEventName } from '../builder/lib/event-label';
import { isPoolLoadPlan } from '../builder/lib/pool-load-plan';
import { poolRoleMessages } from '../builder/lib/pool-role-messages';
import { activeGraph } from '../builder/lib/active-graph';
import { getInstanceDisplayName } from '../builder/lib/instance-key';
import { snapshotPbxStartNode } from '../builder/lib/pbx-snapshot';
import { AVAILABLE_CODECS, COMMAND_TYPES, DEFAULT_CODECS, EVENT_TYPES, getBuiltinAudio, getPoolRole, isPoolNodeType, isRoleTemplate, isStartSourceNodeType, isWebSocketServer, normalizeStartSourceNodeType } from '../builder/types/scenario';

const flowSchema = z.object({
  nodes: z.array(z.object({ id: z.string().min(1), type: z.string(), data: z.record(z.string(), z.unknown()) })).default([]),
  edges: z.array(z.object({ source: z.string(), target: z.string(), sourceHandle: z.string().nullish(), data: z.object({ branchType: z.string().optional() }).nullish() })).default([]),
});
type FlowNode = z.infer<typeof flowSchema>['nodes'][number];
type Data = FlowNode['data'];
type Fact = [string, string];
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const digits = (value: unknown) => /^\d+$/.test(String(value)) ? String(value) : '—';
const dial = (value: unknown) => {
  const user = text(value).replace(/^sips?:/i, '').split(/[@;?]/, 1)[0];
  return /^[\w+*#.-]+$/.test(user) ? user : '';
};
function duration(ms: number) {
  if (ms % 3600000 === 0) return `${ms / 3600000} h`;
  if (ms % 60000 === 0) return `${ms / 60000} min`;
  return `${ms / 1000} s`;
}
const actions = new Set<string>([...COMMAND_TYPES, ...EVENT_TYPES]);
function step(node: FlowNode) {
  const name = node.type === 'command' ? getCanonicalCommandName(text(node.data.command)) : normalizeEventName(text(node.data.event));
  return actions.has(name) ? name : '—';
}

function loadFacts(data: Data, ko: boolean): Fact[] {
  const plan = isPoolLoadPlan(data.loadPlan) ? data.loadPlan : undefined;
  const stages = plan?.stages;
  const first = stages?.[0];
  const mode = first ? plan?.repeat ? (ko ? '반복' : 'Repeat') : (ko ? '단계별' : 'Ramp') : (ko ? '고정' : 'Fixed');
  const rows: Fact[] = [
    [ko ? '부하 패턴' : 'Load profile', mode],
    [ko ? '시작 부하' : 'Initial load', `${digits(first?.cps ?? data.cps ?? 1)} CPS · ${ko ? '동시' : 'concurrent'} ${digits(first?.concurrent ?? data.concurrencyCall ?? 1)}`],
    [ko ? '총 시도 한도' : 'Max calls', digits(data.maxCall ?? 1)],
  ];
  if (data.valuesEachRowOnce && data.valuesCsv) rows.push(['CSV', ko ? '행당 한 번' : 'Once per row']);
  if (stages?.length) rows.push([ko ? '단계' : 'Stages', stages.map(s => `${s.cps} CPS × ${duration(s.seconds * 1000)}`).join(' → ')]);
  if (plan?.durationSeconds) rows.push([ko ? '발신 제한' : 'Duration', duration(plan.durationSeconds * 1000)]);
  const limits = [plan?.minAsr && `ASR < ${plan.minAsr}%`, plan?.maxPddMs && `PDD > ${plan.maxPddMs} ms`,
    plan?.maxLossPercent != null && `RTP > ${plan.maxLossPercent}%`, plan?.maxFailures && `${ko ? '연속 실패' : 'Consecutive failures'} ≥ ${plan.maxFailures}`].filter(Boolean);
  if (limits.length) rows.push([ko ? '자동 중지' : 'Auto-stop', limits.join(' · ')]);
  return rows;
}

function describeLeg(root: FlowNode, path: FlowNode[], branches: string[], byId: Map<string, FlowNode>, profiles: PbxInstanceSettings[], locale: AppLocale, linked: boolean) {
  const ko = locale === 'ko';
  const source = snapshotPbxStartNode({ ...root, position: { x: 0, y: 0 } }, profiles);
  const { data } = source;
  const template = isRoleTemplate(root.type, data);
  const role = getPoolRole(root.type, data);
  const steps = path.map(step);
  const invite = path[steps.indexOf('MakeCall')]?.data;
  const incoming = path[steps.indexOf('Incoming')]?.data;
  const inbound = template ? role === 'uas' : incoming != null && (!invite || steps.indexOf('Incoming') < steps.indexOf('MakeCall'));
  const facts: Fact[] = [];
  const server = isWebSocketServer(data);
  let origin = '', destination = '', via = '';
  if (template) {
    facts.push([poolRoleMessages[locale].template, getInstanceDisplayName(source)]);
  } else {
    const local = dial(data.dn) || dial(data.ani) || (data.startDn ? `${dial(data.startDn)}–${dial(data.endDn)}` : '—');
    const peer = byId.get(text(data.loopbackPeerId))?.data;
    const remote = dial(data.wsPeerDn) || (inbound ? dial(peer?.dn) || dial(peer?.ani) || (incoming.matchMode === 'any_caller' ? '' : dial(incoming.number)) : dial(invite?.number) || dial(invite?.targetUri));
    origin = inbound ? remote || (ko ? '외부 발신' : 'Caller') : local;
    destination = inbound ? dial(incoming.calledNumber) || local : remote || '—';
    const direct = linked || Boolean(data.loopbackPeerId);
    via = direct ? (ko ? '로컬 직결' : 'Loopback') : server ? (data.pbxTransport === 'WSS' ? 'WSS' : 'WS') : 'PBX';
    const transport = SIP_TRANSPORTS.find(t => t === text(data.pbxTransport).toUpperCase()) ?? 'UDP';
    const host = text(data.pbxHost);
    if (server) facts.push([ko ? '수신 주소' : 'Listener', `${transport} · 127.0.0.1:${digits(data.localPort)}`]);
    else if (!direct && isValidPbxAddress(host)) {
      facts.push([data.registrationPolicy === 'independent' ? 'PBX 1' : data.secondaryHost ? (ko ? '주 PBX' : 'Primary PBX') : 'PBX', `${host}:${digits(getPbxPort(text(data.pbxPort), transport))} · ${transport}`]);
    }
    const policy = data.registrationPolicy;
    if (policy === 'independent') facts.push(['PBX 2', `${text(data.secondaryHost)}:${digits(data.secondaryPort)}`]);
    if (data.monitorEnabled === true) facts.push(['OPTIONS', `${digits(data.monitorIntervalSeconds ?? 60)}s · ${digits(data.monitorFailureLimit ?? 3)} ${ko ? '회' : 'failures'}`]);
    if (data.sessionRefreshMethod === 'UPDATE' || data.sessionRefreshMethod === 'OPTIONS' || data.sessionRefreshMethod === 'INVITE') {
      facts.push([ko ? '세션' : 'Session', `${data.sessionRefreshMethod === 'INVITE' ? 're-INVITE' : data.sessionRefreshMethod} · ${digits(data.sessionRefreshIntervalSeconds ?? 1800)}s`]);
    }
    if (data.secondaryHost && (policy === 'standby' || policy === 'dual' || policy === 'active-active')) {
      const copy = ko ? pbxConnectionKo : pbxConnectionEn;
      facts.push([ko ? '보조 PBX' : 'Secondary PBX', `${text(data.secondaryHost)}:${digits(data.secondaryPort)}`],
        [copy.registrationPolicy, copy[policy]]);
      if (policy !== 'active-active') facts.push([ko ? '주 PBX 복귀' : 'Failback', data.manualFailback ? (ko ? '수동' : 'Manual') : (ko ? '자동' : 'Automatic')]);
    }
  }
  if (incoming?.afterSignalNodeId) {
    const trigger = byId.get(text(incoming.afterSignalNodeId));
    if (trigger && step(trigger) === 'Reject') facts.push([ko ? '우회 조건' : 'Reroute', `SIP ${digits(trigger.data.responseCode)}`]);
    else if (trigger && step(trigger) === 'Ringing' && Number(incoming.minSignalDelayMs) > 0) facts.push([ko ? '무응답 우회' : 'No-answer reroute', duration(Number(incoming.minSignalDelayMs))]);
  }
  if (!template && role) {
    const copy = poolRoleMessages[locale];
    facts.push([copy.role, copy[role]], [copy.start, data.startPaused ? copy.manual : copy.automatic]);
  }
  if (!template && isPoolNodeType(root.type) && role !== 'uas') facts.push(...loadFacts(data, ko));
  const codecs = Array.isArray(data.codecs) ? data.codecs.filter(c => AVAILABLE_CODECS.includes(c)) : template ? undefined : DEFAULT_CODECS;
  if (codecs?.length) facts.push([ko ? '설정 코덱' : 'Configured codecs', codecs.join(' · ')]);
  let connected = false;
  let holdMs = 0;
  let peerControlsEnd = false;
  for (const [i, node] of path.entries()) {
    const item = node.data;
    const action = steps[i];
    if (action === 'Connected' || action === 'Answer') connected = true;
    const voice = getBuiltinAudio(item.builtinAudio);
    const filename = text(item.filePath).split(/[\\/]/).pop();
    if (action === 'PlayAudio' || action === 'Ringing' && (filename || voice)) {
      const source = voice ? audioSource[locale].voices[voice.id] : filename && /\.(mp3|wav|pcm)$/i.test(filename) ? filename : '—';
      facts.push([ko ? '음원' : 'Audio', source + (['loop','until_bye'].includes(text(item.playbackMode)) ? (ko ? ' · 반복' : ' · loop') : '')]);
    }
    if (item.waitForPeerHangup === true || item.playbackMode === 'until_bye') {
      peerControlsEnd = true;
      facts.push([ko ? '통화 유지' : 'Hold', ko ? '상대 BYE까지' : 'Until peer BYE']);
    }
    else if ((action === 'Timeout' || action === 'PlayAudio' && item.playbackMode === 'loop') && Number(item.timeout) > 0) {
      const hold = connected && (action === 'PlayAudio' || ['Connected', 'Answer'].includes(steps[i - 1]));
      if (connected) holdMs += Number(item.timeout);
      facts.push([hold ? (ko ? '통화 유지' : 'Hold') : (ko ? '대기' : 'Wait'), duration(Number(item.timeout))]);
    }
    if (action === 'Disconnected' || action === 'Release') connected = false;
  }
  if (invite || incoming || steps.includes('PlayAudio')) {
    const measured = path.some(n => n.data.measureRtp === true);
    const warn = path.some(n => n.data.warnRtp === false);
    const recording = path.some(n => n.data.recordAudio === true);
    if (!template || measured || recording) {
      facts.push(['RTP', [measured ? (ko ? '수신 측정' : 'Measure RX') : (ko ? '수신 측정 꺼짐' : 'RX measurement off'),
        measured && warn && (ko ? '경고 꺼짐' : 'Alerts off'), recording && (ko ? '녹취' : 'Record')].filter(Boolean).join(' · ')]);
    }
  }
  return {
    id: root.id, type: normalizeStartSourceNodeType(root.type), template, origin, destination, via, steps, branches, facts, inbound,
    holdSeconds: peerControlsEnd ? null : holdMs / 1000,
    dialed: !template && Boolean(invite || incoming),
    registered: !template && (role ? data.register !== false : data.register === true || server),
  };
}

export function describeScenario(json: string, profiles: PbxInstanceSettings[], locale: AppLocale) {
  const source = flowSchema.parse(JSON.parse(json || '{}'));
  const {nodes,edges,invalid}=activeGraph(source.nodes,source.edges);
  if(invalid) throw new Error('Invalid disabled branch');
  const byId = new Map(nodes.map(n => [n.id, n]));
  if (nodes.length !== byId.size) throw new Error('Duplicate node');
  const outgoing = new Map<string, FlowNode[]>();
  const failure = new Map<string, FlowNode>();
  for (const edge of edges) {
    const target = byId.get(edge.target);
    if (!target || !byId.has(edge.source)) throw new Error('Invalid edge');
    if (edge.sourceHandle === 'failure' || edge.data?.branchType === 'failure') failure.set(edge.source, target);
    else {
      const next = outgoing.get(edge.source);
      if (next) next.push(target); else outgoing.set(edge.source, [target]);
    }
  }
  const roots = nodes.filter(n => isStartSourceNodeType(n.type));
  const linked = new Set(roots.map(n => text(n.data.loopbackPeerId)).filter(Boolean));
  const legs = roots.flatMap(root => {
    const starts = outgoing.get(root.id) ?? [undefined];
    return starts.map(start => {
      const path: FlowNode[] = [];
      const branches: string[] = [];
      const seen = new Set<string>();
      for (let cursor: FlowNode | undefined = start; cursor; cursor = outgoing.get(cursor.id)?.[0]) {
        if (seen.has(cursor.id) || (outgoing.get(cursor.id)?.length ?? 0) > 1) throw new Error('Invalid path');
        seen.add(cursor.id);
        path.push(cursor);
        const alternate = failure.get(cursor.id);
        if (alternate) branches.push(`${step(cursor)} → ${step(alternate)}`);
      }
      return describeLeg(root, path, branches, byId, profiles, locale, linked.has(root.id));
    });
  });
  if (linked.size) {
    for (const receiver of legs) {
      if (!receiver.inbound || !linked.has(receiver.id)) continue;
      const callers = legs.filter(other => other.dialed && !other.inbound && byId.get(other.id)?.data.loopbackPeerId === receiver.id);
      if (callers.length === 1) {
        receiver.origin = callers[0].origin;
        if (receiver.destination === '—') receiver.destination = callers[0].destination;
      }
    }
  }
  return legs;
}
