import type { Edge, Node } from '@xyflow/react';
import { z } from 'zod';
import type { AppLocale } from '@/lib/i18n/types';
import { getCanonicalCommandName } from '@/features/scenario/builder/lib/command-number';
import { normalizeEventName } from '@/features/scenario/builder/lib/event-label';
import { pbxProfileFields } from '@/features/scenario/builder/lib/pbx-snapshot';
import { poolPerformanceIssue } from '@/features/scenario/builder/lib/pool-load-plan';
import { poolPerformance } from '@/features/scenario/builder/lib/pool-performance-messages';
import { poolRoleMessages } from '@/features/scenario/builder/lib/pool-role-messages';
import { sipHeaderIssue } from '@/features/scenario/builder/lib/sip-headers';
import { sipHeaders } from '@/features/scenario/builder/lib/sip-header-messages';
import {
  AVAILABLE_CODECS, COMMAND_TYPES, EVENT_TYPES, isPoolRole, type StartPoolNodeData,
} from '@/features/scenario/builder/types/scenario';
import { isSingleRegistration } from '@/features/settings/pbx-redundancy';
import { createPbxSettingsSchema } from '@/features/settings/pbx-settings-schema';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { groupSize, inputError, validTarget, type Group } from './group-input';

export type RoleBinding = {
  id: string;
  scenarioId: string;
  rootId: string;
  label: string;
  profileId: string;
  group: Group;
  target: string;
  registerCps: string;
  startPaused: boolean;
  requireAuth?: boolean;
  load: Partial<StartPoolNodeData>;
};

type Flow = { nodes: Node[]; edges: Edge[] };
type Entry = { node: Node; incoming: number; outgoing: Edge[] };
type Fail = (message: string) => never;

const profileSchema = createPbxSettingsSchema();
const groupSchema = z.object({
  startDn: z.string(), endDn: z.string(), authPassword: z.string(),
  dnAccounts: z.array(z.object({ dn: z.string(), authId: z.string(), password: z.string() })).optional(),
});
const text = z.string().optional();
const flag = z.boolean().optional();
const numeric = z.number().optional();
const templateSchema = z.object({
  template: z.literal(true), poolRole: z.custom(isPoolRole), color: text,
  codecs: z.array(z.enum(AVAILABLE_CODECS)).optional(), disabled: z.literal(false).optional(),
});
const stepSchema = z.object({
  label: text, disabled: flag, callId: text, sipInstanceId: text, timeout: numeric, number: text,
  command: z.string().transform(getCanonicalCommandName).pipe(z.enum(COMMAND_TYPES)).optional(),
  event: z.string().transform(normalizeEventName).pipe(z.enum(EVENT_TYPES)).optional(),
  sipHeaders: z.array(z.strictObject({ name: z.string(), value: z.string(), enabled: flag })).optional(),
  answerTrigger: text, responseCode: numeric, measureRtp: flag, warnRtp: flag, recordAudio: flag, autoRecoverRtp: flag,
  filePath: text, builtinAudio: text, playbackMode: text, digits: text, dtmfMode: text, intervalMs: numeric,
  referRecipient: text, targetUser: text, targetHost: text, transferTarget: text, primaryCallId: text, consultCallId: text,
  wanIp: text, calledNumber: text, afterDtmfNodeId: text, afterSignalNodeId: text, minSignalDelayMs: numeric,
  expectedRejectCode: numeric, requireCancel: flag, waitForPeerHangup: flag, requireRinging: flag, matchMode: text,
  expectedDigit: text,
});

function indexGraph(source: Flow) {
  if (!Array.isArray(source.nodes) || !Array.isArray(source.edges)) return;
  const graph = new Map<string, Entry>();
  for (const node of source.nodes) {
    if (typeof node?.id !== 'string' || !node.id || graph.has(node.id)) return;
    graph.set(node.id, { node, incoming: 0, outgoing: [] });
  }
  for (const edge of source.edges) {
    if (!edge) return;
    graph.get(edge.source)?.outgoing.push(edge);
    const target = graph.get(edge.target);
    if (target) target.incoming++;
  }
  return graph;
}

function failure(edge: Edge) {
  return edge.sourceHandle === 'failure' || edge.data?.branchType === 'failure';
}

function selectChain(graph: ReadonlyMap<string, Entry>, root: Entry) {
  if (root.incoming || root.outgoing.length !== 1 || failure(root.outgoing[0])) return;
  const chain = [root];
  const pending = new Map<string, number>();
  for (const { node, outgoing } of chain) {
    if (!Number.isFinite(node.position?.x) || !Number.isFinite(node.position?.y)) return;
    if (outgoing.length > 2 || (outgoing.length === 2 && failure(outgoing[0]) === failure(outgoing[1]))) return;
    for (const edge of outgoing) {
      const child = graph.get(edge.target);
      if (!child || (child.node.type !== 'command' && child.node.type !== 'event')) return;
      if (node.data?.disabled && failure(edge)) return;
      const remaining = (pending.get(edge.target) ?? child.incoming) - 1;
      if (remaining) pending.set(edge.target, remaining);
      else {
        pending.delete(edge.target);
        chain.push(child);
      }
    }
  }
  if (!pending.size) return chain;
}

function outboundSettings({ target, load }: RoleBinding, capacity: number, locale: AppLocale, fail: Fail) {
  const ko = locale === 'ko';
  if (typeof target !== 'string' || !validTarget(target)) {
    fail(ko ? '목적지 번호는 숫자, *, #과 맨 앞의 +만 사용할 수 있습니다.' : 'Enter a destination using digits, *, # and an optional leading +.');
  }
  if (!load || (load.continueOnCallFailure !== undefined && typeof load.continueOnCallFailure !== 'boolean')) {
    fail(poolPerformance[locale].malformed);
  }
  const issue = poolPerformanceIssue(load, locale);
  if (issue) fail(issue);
  const { cps, maxCall, concurrencyCall, loadPlan, continueOnCallFailure } = load;
  if (!Number.isSafeInteger(Number(cps))) fail(poolPerformance[locale].malformed);
  if (Number(concurrencyCall) > capacity || loadPlan?.stages?.some(stage => stage.concurrent > capacity)) {
    fail(ko ? `발신 DN은 ${capacity}개입니다. 각 단계의 동시 통화를 ${capacity} 이하로 줄이세요.`
      : `One call per caller DN. Limit concurrency to ${capacity} or less in every stage.`);
  }
  return {
    cps: Number(cps), maxCall: Number(maxCall), concurrencyCall: Number(concurrencyCall),
    ...(loadPlan && { loadPlan: structuredClone(loadPlan) }),
    ...(continueOnCallFailure !== undefined && { continueOnCallFailure }),
  };
}

function copyStep(node: Node, ids: ReadonlyMap<string, string>, rootId: string, locale: AppLocale, fail: Fail) {
  const { data } = stepSchema.safeParse(node.data);
  const ko = locale === 'ko';
  if (!data || (node.type === 'command') !== !!data.command || (node.type === 'event') !== !!data.event) {
    fail(ko ? '템플릿의 명령 또는 이벤트 설정을 확인하세요.' : 'Check the commands and events in this template.');
  }
  if (data.sipHeaders) {
    const issue = sipHeaderIssue(data.command ?? '', data.sipHeaders, sipHeaders[locale]);
    if (issue) fail(issue);
  }
  for (const key of ['sipInstanceId', 'afterSignalNodeId', 'afterDtmfNodeId'] as const) {
    const old = data[key]?.trim();
    if (!old) continue;
    const id = ids.get(old);
    if (!id || (key === 'sipInstanceId') !== (old === rootId)) {
      fail(ko ? '같은 그룹 안의 노드만 참조할 수 있습니다.' : 'Steps can only reference nodes in their own group.');
    }
    data[key] = id;
  }
  return data;
}

export function materialize(
  bindings: RoleBinding[], sources: ReadonlyMap<string, Flow>, profiles: PbxInstanceSettings[], locale: AppLocale,
): Flow {
  const ko = locale === 'ko';
  if (!bindings.length) throw new Error(ko ? 'UAC 또는 UAS 그룹을 추가하세요.' : 'Add a UAC or UAS group.');
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const graphs = new Map<string, Map<string, Entry>>();
  const used = new Set<string>();
  const registrars = new Map<string, PbxInstanceSettings | undefined>();
  for (const profile of profiles) registrars.set(profile.id, registrars.has(profile.id) ? undefined : profile);
  for (const [index, binding] of bindings.entries()) {
    const label = typeof binding.label === 'string' ? binding.label.trim() : '';
    function fail(message: string): never {
      throw new Error(`${label || `${ko ? '그룹' : 'Group'} ${index + 1}`}: ${message}`);
    }
    const { id, scenarioId, rootId, profileId, registerCps, startPaused } = binding;
    if (!label || typeof id !== 'string' || !id.trim() || Object.hasOwn(Object.prototype, id) || id === 'prototype' || used.has(id)) {
      fail(ko ? '그룹 이름과 중복되지 않는 그룹 ID가 필요합니다.' : 'Use a group name and a unique group ID.');
    }
    used.add(id);
    let graph = graphs.get(scenarioId);
    if (!graph) {
      const source = sources.get(scenarioId);
      if (!source) fail(ko ? '저장한 시나리오를 다시 선택하세요.' : 'Select the saved scenario again.');
      graph = indexGraph(source);
      if (!graph) fail(ko ? '시나리오의 노드와 연결을 확인하세요.' : 'Check the scenario nodes and connections.');
      graphs.set(scenarioId, graph);
    }
    const root = graph.get(rootId);
    const { data: template } = templateSchema.safeParse(root?.node.data);
    if (!root || root.node.type !== 'phonePool' || !template) {
      fail(ko ? 'UAC 또는 UAS 템플릿을 선택하세요.' : 'Select a UAC or UAS template.');
    }
    const chain = selectChain(graph, root);
    if (!chain) fail(ko ? '다른 그룹과 겹치거나 끊긴 연결, 순환 연결을 확인하세요.' : 'Check for shared, missing or cyclic steps in this group.');
    const profile = registrars.get(profileId);
    if (!profileId || !profile || !isSingleRegistration(profile.registrationPolicy) || !profileSchema.safeParse(profile).success) {
      fail(ko ? '설정이 유효한 단일 등록 PBX를 선택하세요.' : 'Choose a valid PBX profile with a single registrar.');
    }
    const { data: group } = groupSchema.safeParse(binding.group);
    if (!group) fail(ko ? '그룹 DN과 인증 정보를 확인하세요.' : 'Check the group DNs and credentials.');
    const issue = inputError(group, ko);
    if (issue) fail(issue);
    const { startDn, endDn, authPassword, dnAccounts } = group;
    if (binding.requireAuth && !authPassword && !dnAccounts?.length) {
      fail(ko ? '공통 비밀번호 또는 DN별 계정 CSV를 다시 입력하세요.' : 'Re-enter the shared password or per-DN accounts CSV.');
    }
    for (let i = 0; i < index; i++) {
      const other = bindings[i].group;
      const last = Math.min(Number(endDn), Number(other.endDn));
      if (last >= Math.max(Number(startDn), Number(other.startDn)) &&
        String(last).padStart(startDn.length, '0') === String(last).padStart(other.startDn.length, '0')) {
        fail(ko ? `${bindings[i].label} 그룹과 DN이 겹칩니다.` : `DNs overlap with ${bindings[i].label}.`);
      }
    }
    if (typeof registerCps !== 'string' || !/^\d+$/.test(registerCps) || Number(registerCps) < 1 || Number(registerCps) > 1000) {
      fail(ko ? '등록 속도는 초당 1~1,000건입니다.' : 'Use 1–1,000 registrations/s.');
    }
    if (typeof startPaused !== 'boolean') fail(poolRoleMessages[locale].invalidStart);
    const { poolRole, color, codecs } = template;
    const outbound = poolRole === 'uac';
    const pool = {
      ...pbxProfileFields(profile, {}), poolRole, label, color, ...(codecs && { codecs }), startDn, endDn,
      register: true, registerCps: Number(registerCps), startPaused, registerAuth: !!(authPassword || dnAccounts),
      ...(dnAccounts ? { dnAccounts } : authPassword && { authPassword }),
      ...(outbound && outboundSettings(binding, groupSize(group), locale, fail)),
    };
    const ids = new Map<string, string>();
    for (const { node } of chain) ids.set(node.id, `${id}-n${ids.size}`);
    const first = chain.find(entry => entry !== root && entry.node.data?.disabled !== true);
    const firstIssue = outbound ? poolRoleMessages[locale].uacFirst : poolRoleMessages[locale].uasFirst;
    if (!first) fail(firstIssue);
    let edgeOrdinal = 0;
    for (const entry of chain) {
      const { node, outgoing } = entry;
      const source = ids.get(node.id)!;
      const data: Node['data'] = entry === root ? pool : copyStep(node, ids, rootId, locale, fail);
      if (entry === first) {
        if (outbound ? data.command !== 'MakeCall' : data.event !== 'Incoming') fail(firstIssue);
        if (outbound) {
          data.number = binding.target;
          delete data.targetUser;
          delete data.targetHost;
          delete data.transferTarget;
        }
      }
      nodes.push({ id: source, type: node.type, position: { x: node.position.x, y: node.position.y }, data });
      for (const edge of outgoing) {
        const condition = edge.data?.condition;
        edges.push({
          id: `${id}-e${edgeOrdinal++}`, source, target: ids.get(edge.target)!, type: edge.type,
          sourceHandle: edge.sourceHandle, targetHandle: edge.targetHandle,
          data: { branchType: failure(edge) ? 'failure' : 'success', ...(typeof condition === 'string' && { condition }) },
        });
      }
    }
  }
  return { nodes, edges };
}
