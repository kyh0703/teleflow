import type { Node, Edge } from '@xyflow/react';
import type { AppLocale } from '@/lib/i18n/types';
import { pbxConnectionEn, type PbxConnectionCopy } from '@/features/settings/pbx-connection-messages';
import {
  getPbxPemPathIssue,
  isValidPbxAddress,
  isValidWebSocketPath,
  isWebSocketTransport,
  PBX_PEM_PATH_FIELDS,
} from '@/features/settings/pbx-profile';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { resolveInstanceAssignments } from './instance-assignment';
import { activeGraph } from './active-graph';
import { isRejectCommand } from './command-number';
import { audioSource, type AudioSourceCopy } from './audio-source-messages';
import { sipHeaders, type SipHeaderCopy } from './sip-header-messages';
import { sipHeaderIssue } from './sip-headers';
import { MAX_REINVITE_TIMEOUT_MS } from './event-defaults';
import { normalizeEventName } from './event-label';
import { nodeRegistration, resolvePbxProfile, type PbxNatProfile } from './pbx-snapshot';
import { terminalOptions } from '@/features/phone/terminal-options';
import { getWanIpUpdateIssue } from './wan-ip-update';
import { isPoolLoadPlan, poolLimits, poolLoadPlanIssue } from './pool-load-plan';
import { poolRoleMessages, type PoolRoleCopy } from './pool-role-messages';
import { poolRoleIssue, validatePoolChains } from './pool-role-validation';
import { hasDialFields } from './role-template';
import {
  getBuiltinAudio,
  getPoolRole,
  isDefaultStartNodeLabel,
  isPhoneNodeType,
  isPhonePoolNodeType,
  isPoolNodeType,
  isRoleTemplate,
  isStartSourceNodeType,
  isTrunkNodeType,
  isTrunkPoolNodeType,
  isWebSocketServer,
  normalizeIncomingMatchMode,
  MAX_CANCEL_TIMEOUT_MS,
  MAX_PLAY_AUDIO_TIMEOUT_MS,
  PLAY_AUDIO_PLAYBACK_MODES,
  START_NODE_TITLE,
  START_POOL_TITLE,
  START_SOURCE_TITLE,
  UPDATE_WAN_IP_TITLE,
} from '../types/scenario';

export interface ValidationError {
  type: 'cycle' | 'isolated' | 'required-field' | 'instance-assignment';
  nodeId?: string;
  message: string;
}

export interface ScenarioValidationOptions {
  locale?: AppLocale;
  pbxInstances?: readonly (PbxNatProfile & Partial<PbxInstanceSettings>)[];
  pbxConnection?: PbxConnectionCopy;
  sipHeaders?: SipHeaderCopy;
  audioSource?: AudioSourceCopy;
  poolRole?: PoolRoleCopy;
}

const MAX_START_POOL_DN_RANGE = 10000;
const rowPlaceholder = /\{\{[^{}]*\}\}/;

/**
 * Check if creating a new connection would form a cycle using DFS.
 * Returns true if a cycle would be created, false otherwise.
 */
export function wouldCreateCycle(
  nodes: Node[],
  edges: Edge[],
  newConnection: { source: string; target: string }
): boolean {
  // Create adjacency list with the new edge included
  const adjacencyList = new Map<string, string[]>();

  // Add all existing edges
  edges.forEach((edge) => {
    if (!adjacencyList.has(edge.source)) {
      adjacencyList.set(edge.source, []);
    }
    adjacencyList.get(edge.source)!.push(edge.target);
  });

  // Add the proposed new edge
  if (!adjacencyList.has(newConnection.source)) {
    adjacencyList.set(newConnection.source, []);
  }
  adjacencyList.get(newConnection.source)!.push(newConnection.target);

  // DFS from newConnection.target to see if we can reach newConnection.source
  const visited = new Set<string>();
  const stack = [newConnection.target];

  while (stack.length > 0) {
    const current = stack.pop()!;

    if (current === newConnection.source) {
      return true; // Cycle detected
    }

    if (visited.has(current)) {
      continue;
    }

    visited.add(current);

    const neighbors = adjacencyList.get(current) || [];
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        stack.push(neighbor);
      }
    }
  }

  return false; // No cycle
}

/**
 * Detect cycles in the entire graph using DFS with recursion stack.
 * Returns array of validation errors for nodes involved in cycles.
 */
export function detectCycles(nodes: Node[], edges: Edge[], locale: AppLocale = 'en'): ValidationError[] {
  const adjacencyList = new Map<string, string[]>();

  // Build adjacency list
  edges.forEach((edge) => {
    if (!adjacencyList.has(edge.source)) {
      adjacencyList.set(edge.source, []);
    }
    adjacencyList.get(edge.source)!.push(edge.target);
  });

  const visited = new Set<string>();
  const recursionStack = new Set<string>();
  const cycleNodes = new Set<string>();

  function dfs(nodeId: string): boolean {
    visited.add(nodeId);
    recursionStack.add(nodeId);

    const neighbors = adjacencyList.get(nodeId) || [];
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        if (dfs(neighbor)) {
          cycleNodes.add(nodeId);
          cycleNodes.add(neighbor);
          return true;
        }
      } else if (recursionStack.has(neighbor)) {
        // Back edge found - cycle detected
        cycleNodes.add(nodeId);
        cycleNodes.add(neighbor);
        return true;
      }
    }

    recursionStack.delete(nodeId);
    return false;
  }

  // Run DFS from all unvisited nodes
  nodes.forEach((node) => {
    if (!visited.has(node.id)) {
      dfs(node.id);
    }
  });

  // Return errors for all nodes in cycles
  return Array.from(cycleNodes).map((nodeId) => ({
    type: 'cycle',
    nodeId,
    message: locale === 'ko' ? '순환 연결을 해제하세요.' : 'Node is part of a cycle',
  }));
}

/**
 * Detect isolated nodes (nodes not reachable from any Start entry point).
 * Uses BFS from all persisted start-source nodes.
 */
export function detectIsolatedNodes(nodes: Node[], edges: Edge[], locale: AppLocale = 'en'): ValidationError[] {
  const startSourceIds = nodes
    .filter((node) => isStartSourceNodeType(node.type))
    .map((node) => node.id);

  if (startSourceIds.length === 0) {
    // No start sources - all other nodes are isolated
    return nodes
      .filter((node) => !isStartSourceNodeType(node.type))
      .map((node) => ({
        type: 'isolated',
        nodeId: node.id,
        message: locale === 'ko' ? '시작 단말을 추가하세요.' : `No ${START_SOURCE_TITLE} found`,
      }));
  }

  const { assignedInstanceIds, conflicts } = resolveInstanceAssignments(nodes, edges);

  // Return errors for all unreachable nodes
  return nodes
    .filter(
      (node) =>
        (node.type === 'command' || node.type === 'event') &&
        !assignedInstanceIds.has(node.id) &&
        !conflicts.has(node.id)
    )
    .map((node) => ({
      type: 'isolated',
      nodeId: node.id,
      message: locale === 'ko' ? '시작 단말에 연결하세요.' : `Node is not connected to a ${START_SOURCE_TITLE}`,
    }));
}

/**
 * Validate that all command/event nodes have a SIP instance assignment.
 */
export function validateInstanceAssignments(nodes: Node[], edges: Edge[], locale: AppLocale = 'en'): ValidationError[] {
  const ko = locale === 'ko';
  const errors: ValidationError[] = [];
  const { assignedInstanceIds, conflicts } = resolveInstanceAssignments(nodes, edges);

  nodes.forEach((node) => {
    if (node.type === 'command' || node.type === 'event') {
      const data = node.data as any;
      if (conflicts.has(node.id)) {
        errors.push({
          type: 'instance-assignment',
          nodeId: node.id,
          message: ko ? '하나의 시작 단말에만 연결하세요.' : `${node.type === 'command' ? 'Command' : 'Event'} node is assigned to more than one ${START_SOURCE_TITLE}`,
        });
        return;
      }

      const instanceId = assignedInstanceIds.get(node.id);
      if (instanceId !== undefined) {
        if (node.type === 'event' && normalizeEventName(data.event) === 'Incoming' &&
          (rowPlaceholder.test(getStringValue(data.calledNumber)) ||
            (normalizeIncomingMatchMode(data.matchMode, data.number) === 'caller_number' && rowPlaceholder.test(getStringValue(data.number))))) {
          const pool = nodes.find((source) => source.id === instanceId && isPoolNodeType(source.type));
          const plan = pool?.data.loadPlan;
          if (pool?.data.valuesCsv && (getPositiveInteger(pool.data.concurrencyCall) > 1 ||
            (isPoolLoadPlan(plan) && plan.stages?.some((stage) => stage.concurrent > 1)))) {
            errors.push({
              type: 'required-field',
              nodeId: instanceId,
              message: ko ? 'CSV 착신 필터를 쓸 때는 모든 단계의 동시 통화 수를 1로 설정하세요.' : 'Incoming filters from CSV require a concurrency of 1 in every stage.',
            });
          }
        }
        return;
      }

      if (node.type === 'event' && normalizeEventName(data.event) === 'Incoming') {
        errors.push({
          type: 'instance-assignment',
          nodeId: node.id,
          message: ko ? 'Incoming을 시작 단말의 흐름에 연결하세요.' : `Incoming event must connect to a ${START_SOURCE_TITLE} chain`,
        });
        return;
      }

      errors.push({
        type: 'instance-assignment',
        nodeId: node.id,
        message: ko ? '시작 단말의 흐름에 연결하세요.' : `${node.type === 'command' ? 'Command' : 'Event'} node must be connected to a ${START_SOURCE_TITLE} chain`,
      });
    }
  });

  return errors;
}

export function validateRequiredFields(
  nodes: Node[],
  headerCopy: SipHeaderCopy = sipHeaders.en,
  audioCopy: AudioSourceCopy = audioSource.en,
  roleCopy: PoolRoleCopy = poolRoleMessages.en,
  roleStarts?: ReadonlyMap<string, Node>,
  locale: AppLocale = 'en',
): ValidationError[] {
  const ko = locale === 'ko';
  const errors: ValidationError[] = [];
  const usedDNs = new Map<string, string>();

  nodes.forEach((node) => {
    const data = node.data as any;

    if (data.poolRole !== undefined || data.startPaused !== undefined || data.template !== undefined) {
      const issue = poolRoleIssue(node, roleCopy);
      if (issue) errors.push({ type: 'required-field', nodeId: node.id, message: issue });
      if (isRoleTemplate(node.type, data)) return;
    }
    if (data.loadPlan !== undefined && getPoolRole(node.type, data) !== 'uas') {
      const issue = isPoolNodeType(node.type) ? poolLoadPlanIssue(data.loadPlan, locale)
        : ko ? '부하 계획은 Phone Pool 또는 Trunk Pool에서만 사용할 수 있습니다.' : 'Load plans require a Phone Pool or Trunk Pool.';
      if (issue) errors.push({ type: 'required-field', nodeId: node.id, message: issue });
    }

    if (data.sipHeaders !== undefined) {
      const issue = sipHeaderIssue(node.type === 'command' ? data.command : '', data.sipHeaders, headerCopy);
      if (issue) errors.push({ type: 'required-field', nodeId: node.id, message: `${headerCopy.title}: ${issue}` });
    }

    if (data.playbackMode !== undefined && (node.type !== 'command' || data.command !== 'PlayAudio' ||
      (data.playbackMode !== 'input_timeout' && !PLAY_AUDIO_PLAYBACK_MODES.includes(data.playbackMode)))) {
      errors.push({ type: 'required-field', nodeId: node.id, message: audioCopy.invalidMode });
    }
    if (data.playbackMode === 'loop' && data.timeout !== undefined &&
      (!Number.isInteger(data.timeout) || data.timeout < 1 || data.timeout > MAX_PLAY_AUDIO_TIMEOUT_MS)) {
      errors.push({ type: 'required-field', nodeId: node.id, message: audioCopy.invalidDuration });
    }

    if (data.builtinAudio !== undefined) {
      const supportsVoice = node.type === 'command' && (data.command === 'PlayAudio' || data.command === 'Ringing');
      if (!supportsVoice || !getBuiltinAudio(data.builtinAudio)) {
        errors.push({ type: 'required-field', nodeId: node.id, message: audioCopy.invalidVoice });
      } else if (getStringValue(data.filePath)) {
        errors.push({ type: 'required-field', nodeId: node.id, message: audioCopy.conflict });
      }
    } else if (node.type === 'command' && data.command === 'PlayAudio' && !getStringValue(data.filePath)) {
      errors.push({ type: 'required-field', nodeId: node.id, message: audioCopy.required });
    }

    if (node.type === 'command') {
      if (data.command === 'MakeCall') {
        const root = roleStarts?.get(node.id);
        const outbound = root?.data.poolRole === 'uac';
        if (outbound && isRoleTemplate(root.type, root.data)) {
          if (hasDialFields(data)) errors.push({ type: 'required-field', nodeId: node.id, message: roleCopy.templateRuntime });
        } else if (!getStringValue(data.number) || (outbound && getStringValue(data.targetUri))) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: outbound ? roleCopy.targetRequired : ko ? '대상 번호를 입력하세요.' : 'MakeCall command requires number',
          });
        }
      }

      if (data.command === 'BlindTransfer') {
        if (!data.number || data.number.trim() === '') {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? '호전환 대상 번호를 입력하세요.' : 'BlindTransfer command requires number',
          });
        }
      }

      if (data.command === 'ReferCall' || data.command === 'AcceptRefer') {
        const dial = /^[0-9A-Za-z+*#._-]+$/;
        if (data.command === 'ReferCall' && !dial.test(getStringValue(data.referRecipient))) {
          errors.push({ type: 'required-field', nodeId: node.id, message: ko ? 'REFER 수신자 번호를 확인하세요.' : 'ReferCall REFER recipient must be a dial string' });
        }
        if (!dial.test(getStringValue(data.number))) {
          errors.push({ type: 'required-field', nodeId: node.id, message: ko ? '발신 대상 번호를 확인하세요.' : `${data.command} destination must be a dial string` });
        }
        if (data.timeout !== undefined && (!Number.isInteger(data.timeout) || data.timeout < 1)) {
          errors.push({ type: 'required-field', nodeId: node.id, message: ko ? '제한 시간을 1ms 이상으로 설정하세요.' : `${data.command} timeout must be a positive number of milliseconds` });
        }
      }

      if (data.command === 'Cancel' && data.timeout !== undefined &&
        (!Number.isInteger(data.timeout) || data.timeout < 1 || data.timeout > MAX_CANCEL_TIMEOUT_MS)) {
        errors.push({ type: 'required-field', nodeId: node.id, message: ko ? `취소 제한 시간은 1~${MAX_CANCEL_TIMEOUT_MS}ms 사이의 정수여야 합니다.` : `Cancel timeout must be a whole number from 1 to ${MAX_CANCEL_TIMEOUT_MS} ms` });
      }

      if (data.command === 'MuteTransfer') {
        if (!data.primaryCallId || data.primaryCallId.trim() === '') {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? '기본 통화 ID를 입력하세요.' : 'MuteTransfer command requires primaryCallId',
          });
        }
        if (!data.consultCallId || data.consultCallId.trim() === '') {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? '상담 통화 ID를 입력하세요.' : 'MuteTransfer command requires consultCallId',
          });
        }
      }

      if (isRejectCommand(data.command)) {
        if (!Number.isInteger(data.responseCode)) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? '거절 응답 코드를 선택하세요.' : 'Reject command requires responseCode',
          });
        } else if (data.responseCode < 400 || data.responseCode > 699) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? '400~699 사이의 거절 코드를 입력하세요.' : 'Reject command requires a failure responseCode (400-699)',
          });
        }
      }
    } else if (node.type === 'event') {
      const eventName = normalizeEventName(data.event);

      if (eventName === 'ReInviteReceived') {
        if (data.callId !== undefined && typeof data.callId !== 'string') {
          errors.push({ type: 'required-field', nodeId: node.id, message: ko ? '통화 ID는 문자열이어야 합니다.' : 'ReInviteReceived callId must be a string' });
        }
        if (data.timeout !== undefined && (!Number.isInteger(data.timeout) || data.timeout < 1 || data.timeout > MAX_REINVITE_TIMEOUT_MS)) {
          errors.push({ type: 'required-field', nodeId: node.id, message: ko ? `제한 시간은 1~${MAX_REINVITE_TIMEOUT_MS}ms 사이의 정수여야 합니다.` : `ReInviteReceived timeout must be a whole number from 1 to ${MAX_REINVITE_TIMEOUT_MS} ms` });
        }
      }

      if (data.waitForPeerHangup !== undefined && (data.waitForPeerHangup !== true || eventName !== 'Disconnected' ||
        data.timeout !== undefined || data.requireCancel || data.expectedRejectCode !== undefined)) {
        errors.push({ type: 'required-field', nodeId: node.id, message: ko ? '상대 BYE를 기다리려면 Disconnected에서 제한 시간, CANCEL과 거절 조건을 제거하세요.' : 'Waiting for peer BYE requires a Disconnected event without timeout, CANCEL or rejection' });
      }
      if (data.expectedRejectCode !== undefined && (eventName !== 'Disconnected' || data.requireCancel ||
        !Number.isInteger(data.expectedRejectCode) || data.expectedRejectCode < 400 || data.expectedRejectCode > 699)) {
        errors.push({ type: 'required-field', nodeId: node.id, message: ko ? 'Disconnected에서 CANCEL을 해제하고 400~699 사이의 거절 코드를 입력하세요.' : 'Expected INVITE rejection requires a Disconnected event with a 400–699 code and no CANCEL condition' });
      }

      if (eventName === 'Incoming') {
        const incomingMatchMode = normalizeIncomingMatchMode(data.matchMode, data.number);

        if (incomingMatchMode === 'caller_number' && (!data.number || data.number.trim() === '')) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? '필터에 발신 번호를 입력하세요.' : 'Incoming event requires a caller number when caller filter is enabled',
          });
        }

        if (!(roleStarts?.get(node.id)?.data.poolRole === 'uas' && data.timeout === undefined) && (!data.timeout || data.timeout <= 0)) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? '착신 대기 시간을 0보다 크게 설정하세요.' : 'Incoming event requires a positive timeout value',
          });
        }
      }

      if (eventName === 'Timeout') {
        if (!data.timeout || data.timeout <= 0) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? '대기 시간을 0보다 크게 설정하세요.' : 'Timeout event requires a positive timeout value',
          });
        }
      }
    } else if (isPhoneNodeType(node.type)) {
      if (!getStringValue(data.dn)) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? '내선 번호를 입력하세요.' : `${START_NODE_TITLE} requires Number`,
        });
      } else {
        const dn = data.dn.trim();
        claimValidationDN(usedDNs, dn, node.id, errors, ko);
      }
      validateLocalEndpoint(node, data, errors, ko);
    } else if (isTrunkNodeType(node.type)) {
      validateLocalEndpoint(node, data, errors, ko);
    } else if (isPoolNodeType(node.type)) {
      if (!isTrunkPoolNodeType(node.type)) {
        const startDn = getStringValue(data.startDn);
        const endDn = getStringValue(data.endDn);
        if (!startDn || !endDn) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? '시작 DN과 마지막 DN을 입력하세요.' : `${START_POOL_TITLE} requires start and end DN`,
        });
      } else if (!isNumericString(startDn) || !isNumericString(endDn)) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? 'DN 범위에 숫자만 입력하세요.' : `${START_POOL_TITLE} DN range must be numeric`,
        });
      } else if (Number.parseInt(endDn, 10) < Number.parseInt(startDn, 10)) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? '마지막 DN은 시작 DN 이상이어야 합니다.' : `${START_POOL_TITLE} end DN must be greater than or equal to start DN`,
        });
      } else {
        const start = Number.parseInt(startDn, 10);
        const end = Number.parseInt(endDn, 10);
        const rangeSize = end - start + 1;
        if (rangeSize > MAX_START_POOL_DN_RANGE) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: ko ? `DN은 최대 ${MAX_START_POOL_DN_RANGE}개까지 지정할 수 있습니다.` : `${START_POOL_TITLE} range is too large`,
          });
        } else {
          const width = startDn.length;
          for (let dn = start; dn <= end; dn += 1) {
            claimValidationDN(usedDNs, String(dn).padStart(width, '0'), node.id, errors, ko);
          }
        }
      }
      }

      validateLocalEndpoint(node, data, errors, ko);
      if (getPoolRole(node.type, data) === 'uas') return;
      if (getPositiveInteger(data.cps) <= 0) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? 'CPS를 1 이상으로 설정하세요.' : `${START_POOL_TITLE} requires CPS greater than 0`,
        });
      }
      if (getPositiveInteger(data.maxCall) <= 0) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? '최대 통화 수를 1 이상으로 설정하세요.' : `${START_POOL_TITLE} requires MAX_CALL greater than 0`,
        });
      } else if (getPositiveInteger(data.maxCall) > poolLimits.maxCall) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? `최대 통화 수는 ${poolLimits.maxCall} 이하로 설정하세요.` : `${START_POOL_TITLE} MAX_CALL is too large`,
        });
      }
      if (getPositiveInteger(data.concurrencyCall) <= 0) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? '동시 통화 수를 1 이상으로 설정하세요.' : `${START_POOL_TITLE} requires CONCURRENCY_CALL greater than 0`,
        });
      } else if (getPositiveInteger(data.concurrencyCall) > poolLimits.concurrencyCall) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: ko ? `동시 통화 수는 ${poolLimits.concurrencyCall} 이하로 설정하세요.` : `${START_POOL_TITLE} CONCURRENCY_CALL is too large`,
        });
      }
    }
  });

  return errors;
}

function getStringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function getPositiveInteger(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return 0;
    }
    return Number.parseInt(trimmed, 10);
  }
  return 0;
}

function claimValidationDN(
  usedDNs: Map<string, string>,
  dn: string,
  nodeId: string,
  errors: ValidationError[],
  ko: boolean,
) {
  const existingNodeID = usedDNs.get(dn);
  if (existingNodeID && existingNodeID !== nodeId) {
    errors.push({
      type: 'required-field',
      nodeId,
      message: ko ? `이미 사용 중인 DN입니다: ${dn}` : `DN ${dn} must be unique`,
    });
    return;
  }

  usedDNs.set(dn, nodeId);
}

function isNumericString(value: string): boolean {
  return /^\d+$/.test(value);
}

function validateLocalEndpoint(node: Node, data: Record<string, unknown>, errors: ValidationError[], ko: boolean) {
  if (data.useCustomLocalEndpoint !== true) {
    return;
  }

  const localPort = getPositiveInteger(data.localPort);
  if (localPort < 1 || localPort > 65535) {
    errors.push({
      type: 'required-field',
      nodeId: node.id,
      message: ko ? '로컬 포트를 1~65535 사이로 설정하세요.' : 'Local port must be between 1 and 65535',
    });
  }
}

function getWebSocketIssue(
  transport: string,
  settings: Partial<Record<keyof PbxInstanceSettings, unknown>>,
  copy: PbxConnectionCopy
): string | undefined {
  const { wsPath, tlsServerName } = settings;
  if (wsPath !== undefined && (typeof wsPath !== 'string' || !isValidWebSocketPath(wsPath))) {
    return copy.wsPathInvalid;
  }
  if (transport !== 'WSS') return;
  const serverName = getStringValue(tlsServerName);
  if (PBX_PEM_PATH_FIELDS.some((field) => getPbxPemPathIssue(field, settings[field])) ||
    (tlsServerName !== undefined && typeof tlsServerName !== 'string') ||
    (serverName && !isValidPbxAddress(serverName))) {
    return copy.wssSecurityInvalid;
  }
}

function isRegisterEnabled(data: Record<string, unknown>): boolean {
  return data.register !== false;
}

function isPbxRoutedCommand(node: Node): boolean {
  if (node.type !== 'command') {
    return false;
  }

  const data = node.data as Record<string, unknown>;
  const command = getStringValue(data.command);
  const number = getStringValue(data.number);

  return command === 'ReferCall' || command === 'AcceptRefer' || ((command === 'MakeCall' || command === 'BlindTransfer') && number !== '');
}

function getStartNodeReference(node: Node): string | null {
  const data = node.data as Record<string, unknown>;
  if (isPhonePoolNodeType(node.type)) {
    const startDn = getStringValue(data.startDn);
    const endDn = getStringValue(data.endDn);
    if (startDn && endDn) {
      return `${START_POOL_TITLE} ${startDn}-${endDn}`;
    }
    return START_POOL_TITLE;
  }
  if (isTrunkPoolNodeType(node.type)) {
    return 'Trunk Pool';
  }
  if (isTrunkNodeType(node.type)) {
    return 'Trunk';
  }

  const dn = getStringValue(data.dn);
  if (dn) {
    return `${START_NODE_TITLE} ${dn}`;
  }

  const label = getStringValue(data.label);
  if (label && !isDefaultStartNodeLabel(label)) {
    return `${START_NODE_TITLE} ${label}`;
  }

  return null;
}

function getPbxRequiredMessage(node: Node, ko: boolean): string {
  const start = getStartNodeReference(node) ?? START_NODE_TITLE;
  return ko ? `${start}: PBX를 설정하세요.` : `${start} requires PBX setting`;
}

const handsetFields: Record<string, true> = {
  editorLane: true, editorNote: true, editorPinned: true,
  label: true, color: true, dn: true, wsPeerDn: true, wsWebRTC: true, register: true,
  useCustomLocalEndpoint: true, localIp: true, localPort: true, pbxTransport: true, wsPath: true,
  codecs: true, tlsCertFile: true, tlsKeyFile: true, registerAuth: true, srtp: true,
};

function validateHandset(phone: Node, nodes: Node[], edges: Edge[], copy: PbxConnectionCopy): ValidationError[] {
  const errors: ValidationError[] = [];
  const issue = (node: Node, message: string) => errors.push({ type: 'required-field', nodeId: node.id, message });
  const { data } = phone;
  const transport = getStringValue(data.pbxTransport).toUpperCase();
  if (phone.type !== 'phone' || typeof data.wsPeerDn !== 'string' || !isNumericString(data.wsPeerDn) ||
    typeof data.dn !== 'string' || !isNumericString(data.dn) || data.register !== false ||
    data.useCustomLocalEndpoint !== true || data.localIp !== '127.0.0.1' || !isWebSocketTransport(transport) ||
    (data.wsWebRTC !== undefined && typeof data.wsWebRTC !== 'boolean') ||
    (data.registerAuth !== undefined && data.registerAuth !== false) || (data.srtp !== undefined && data.srtp !== false) ||
    (transport === 'WS' && (data.tlsCertFile !== undefined || data.tlsKeyFile !== undefined)) ||
    Object.keys(data).some((key) => data[key] !== undefined && !Object.hasOwn(handsetFields, key))) {
    issue(phone, copy.wsServerInvalid);
  }
  const wsIssue = getWebSocketIssue(transport, data, copy);
  if (wsIssue) issue(phone, wsIssue);

  const links = edges.filter((edge) => edge.source === phone.id);
  if (links.length !== 1 || nodes.some((node) => node !== phone && isStartSourceNodeType(node.type))) {
    issue(phone, copy.wsServerCallInvalid);
  }
  for (const node of nodes) {
    if (node.type !== 'command' && node.type !== 'event') continue;
    const step = node.data;
    const command = getStringValue(step.command);
    const event = normalizeEventName(getStringValue(step.event));
    const first = command === 'MakeCall' || event === 'Incoming';
    if (first !== (node.id === links[0]?.target) || (command === 'MakeCall' && step.number !== data.wsPeerDn) ||
      step.targetUri || step.targetHost || step.targetUser || step.transferTarget || step.referRecipient ||
      ['BlindTransfer', 'MuteTransfer', 'ReferCall', 'AcceptRefer', 'UpdateWANIP'].includes(command) || event === 'Transferred') {
      issue(node, copy.wsServerCallInvalid);
    }
    if (data.wsWebRTC && (['PlayAudio', 'SendDTMF', 'Hold', 'Retrieve'].includes(command) ||
      ['DtmfReceived', 'Held', 'Retrieved'].includes(event) || step.measureRtp || step.filePath || step.builtinAudio)) {
      issue(node, copy.wsServerMediaInvalid);
    }
  }
  return errors;
}

export function validatePbxRequirements(
  nodes: Node[],
  edges: Edge[],
  options: ScenarioValidationOptions = {}
): ValidationError[] {
  const ko = options.locale === 'ko';
  const handset = nodes.find((node) => isWebSocketServer(node.data));
  if (handset) return validateHandset(handset, nodes, edges, options.pbxConnection ?? pbxConnectionEn);
  const { assignedInstanceIds } = resolveInstanceAssignments(nodes, edges);
  const instanceIdsRequiringPbx = new Set<string>();
  const errors: ValidationError[] = [];

  nodes.forEach((node) => {
    if (
      isStartSourceNodeType(node.type) &&
      !isRoleTemplate(node.type, node.data) &&
      isRegisterEnabled(node.data)
    ) {
      instanceIdsRequiringPbx.add(node.id);
      return;
    }

    if (node.type === 'command' && node.data.command === 'UpdateWANIP') {
      const instanceId = assignedInstanceIds.get(node.id);
      const instance = instanceId ? nodes.find(({ id }) => id === instanceId) : undefined;
      const issue = getWanIpUpdateIssue(node.data.wanIp, instance, options.pbxInstances, options.locale);
      if (issue) {
        errors.push({ type: 'required-field', nodeId: node.id, message: `${UPDATE_WAN_IP_TITLE}: ${issue.message}` });
      }
    }

    if (isPbxRoutedCommand(node)) {
      const assignedInstanceId = assignedInstanceIds.get(node.id);
      if (assignedInstanceId) {
        instanceIdsRequiringPbx.add(assignedInstanceId);
      }
      const command = node.data.command;
      if ((command === 'ReferCall' || command === 'AcceptRefer') && assignedInstanceId) {
        const endpoint = nodes.find(({ id }) => id === assignedInstanceId);
        if (endpoint && (isPoolNodeType(endpoint.type) || getStringValue(endpoint.data.loopbackPeerId))) {
          errors.push({ type: 'required-field', nodeId: node.id, message: ko ? 'PBX가 설정된 단일 단말에 연결하세요.' : `${command} requires a single instance with a configured PBX` });
        } else if (endpoint && command === 'AcceptRefer' &&
          (!isPhoneNodeType(endpoint.type) || endpoint.data.register === false || endpoint.data.registerAuth !== true)) {
          errors.push({ type: 'required-field', nodeId: node.id, message: ko ? 'PBX에 등록하는 전화기에 연결하고, 실행 버튼 옆에서 REGISTER 프로파일을 고르세요.' : 'AcceptRefer requires a phone that registers with the PBX and a REGISTER profile chosen next to Run' });
        }
      }
    }
  });

  const profiles = options.pbxInstances ?? [];
  for (const node of nodes) {
    if (!isStartSourceNodeType(node.type) || isRoleTemplate(node.type, node.data)) continue;

    const profile = resolvePbxProfile(node.data, profiles);
    if (isPhoneNodeType(node.type) && !terminalOptions.safeParse(node.data).success) {
      errors.push({ type: 'required-field', nodeId: node.id, message: (options.pbxConnection ?? pbxConnectionEn).invalidTerminalOptions });
    }
    const registration = nodeRegistration(node, profile, profiles);
    if (registration.issue) {
      const issue = (options.pbxConnection ?? pbxConnectionEn)[registration.issue];
      errors.push({ type: 'required-field', nodeId: node.id, message: `${getStartNodeReference(node) ?? START_NODE_TITLE}: ${issue}` });
      continue;
    }
    if (instanceIdsRequiringPbx.has(node.id) && !profile && !getStringValue(node.data.pbxHost)) {
      const role = getPoolRole(node.type, node.data);
      const message = role ? `${role.toUpperCase()}: ${(options.poolRole ?? poolRoleMessages[options.locale ?? 'en']).pbx}` : getPbxRequiredMessage(node, ko);
      errors.push({ type: 'required-field', nodeId: node.id, message });
    }

    const transport = profile ? profile.transport : getStringValue(node.data.pbxTransport).toUpperCase();
    if (!transport || !isWebSocketTransport(transport)) continue;
    const issue = getWebSocketIssue(transport, profile ?? node.data, options.pbxConnection ?? pbxConnectionEn);
    if (issue) errors.push({ type: 'required-field', nodeId: node.id, message: `${getStartNodeReference(node) ?? START_NODE_TITLE}: ${issue}` });
  }
  return errors;
}

/**
 * Run all validation checks and return combined errors.
 */
export function validateScenario(
  nodes: Node[],
  edges: Edge[],
  options: ScenarioValidationOptions = {}
): ValidationError[] {
  const errors: ValidationError[] = [];

  const locale = options.locale ?? 'en';
  const active = activeGraph(nodes, edges);
  if (active.invalid) return [{
    type: 'required-field', nodeId: active.invalid,
    message: locale === 'ko' ? '시작 단말이나 분기, 순환 연결은 건너뛸 수 없습니다.' : 'Cannot skip a source, branch or cycle.',
  }];
  errors.push(...detectCycles(nodes, edges, locale));
  errors.push(...detectIsolatedNodes(active.nodes, active.edges, locale));
  errors.push(...validateInstanceAssignments(active.nodes, active.edges, locale));
  const roleCopy = options.poolRole ?? poolRoleMessages[locale];
  const roleStarts = validatePoolChains(active.nodes, active.edges, roleCopy, errors);
  errors.push(...validateRequiredFields(active.nodes, options.sipHeaders ?? sipHeaders[locale], options.audioSource ?? audioSource[locale], roleCopy, roleStarts, locale));
  errors.push(...validatePbxRequirements(active.nodes, active.edges, options));

  return errors;
}
