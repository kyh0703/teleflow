import type { Node, Edge } from '@xyflow/react';
import { resolveInstanceAssignments } from './instance-assignment';
import { isRejectCommand } from './command-number';
import { normalizeEventName } from './event-label';
import {
  isDefaultStartNodeLabel,
  isPhoneNodeType,
  isPhonePoolNodeType,
  isPoolNodeType,
  isStartSourceNodeType,
  isTrunkNodeType,
  isTrunkPoolNodeType,
  normalizeIncomingMatchMode,
  START_NODE_TITLE,
  START_POOL_TITLE,
  START_SOURCE_TITLE,
} from '../types/scenario';

export interface ValidationError {
  type: 'cycle' | 'isolated' | 'required-field' | 'instance-assignment';
  nodeId?: string;
  message: string;
}

export interface ValidationPbxInstance {
  id: string;
  host: string;
}

export interface ScenarioValidationOptions {
  pbxInstances?: ValidationPbxInstance[];
}

const MAX_START_POOL_DN_RANGE = 10000;
const MAX_START_POOL_CALLS = 100000;
const MAX_START_POOL_CONCURRENCY = 1000;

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
export function detectCycles(nodes: Node[], edges: Edge[]): ValidationError[] {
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
    message: 'Node is part of a cycle',
  }));
}

/**
 * Detect isolated nodes (nodes not reachable from any Start entry point).
 * Uses BFS from all persisted start-source nodes.
 */
export function detectIsolatedNodes(nodes: Node[], edges: Edge[]): ValidationError[] {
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
        message: `No ${START_SOURCE_TITLE} found`,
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
      message: `Node is not connected to a ${START_SOURCE_TITLE}`,
    }));
}

/**
 * Validate that all command/event nodes have a SIP instance assignment.
 */
export function validateInstanceAssignments(nodes: Node[], edges: Edge[]): ValidationError[] {
  const errors: ValidationError[] = [];
  const { assignedInstanceIds, conflicts } = resolveInstanceAssignments(nodes, edges);

  nodes.forEach((node) => {
    if (node.type === 'command' || node.type === 'event') {
      const data = node.data as any;
      if (conflicts.has(node.id)) {
        errors.push({
          type: 'instance-assignment',
          nodeId: node.id,
          message: `${node.type === 'command' ? 'Command' : 'Event'} node is assigned to more than one ${START_SOURCE_TITLE}`,
        });
        return;
      }

      if (assignedInstanceIds.has(node.id)) {
        return;
      }

      if (node.type === 'event' && normalizeEventName(data.event) === 'Incoming') {
        errors.push({
          type: 'instance-assignment',
          nodeId: node.id,
          message: `Incoming event must connect to a ${START_SOURCE_TITLE} chain`,
        });
        return;
      }

      errors.push({
        type: 'instance-assignment',
        nodeId: node.id,
        message: `${node.type === 'command' ? 'Command' : 'Event'} node must be connected to a ${START_SOURCE_TITLE} chain`,
      });
    }
  });

  return errors;
}

/**
 * Validate required fields for specific node types.
 * - MakeCall command: requires number
 * - Timeout event: requires timeout
 * - Start Node: requires dn
 */
export function validateRequiredFields(nodes: Node[]): ValidationError[] {
  const errors: ValidationError[] = [];
  const usedDNs = new Map<string, string>();

  nodes.forEach((node) => {
    const data = node.data as any;

    if (node.type === 'command') {
      if (data.command === 'MakeCall') {
        if (!data.number || data.number.trim() === '') {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'MakeCall command requires number',
          });
        }
      }

      if (data.command === 'BlindTransfer') {
        if (!data.number || data.number.trim() === '') {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'BlindTransfer command requires number',
          });
        }
      }

      if (data.command === 'MuteTransfer') {
        if (!data.primaryCallId || data.primaryCallId.trim() === '') {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'MuteTransfer command requires primaryCallId',
          });
        }
        if (!data.consultCallId || data.consultCallId.trim() === '') {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'MuteTransfer command requires consultCallId',
          });
        }
      }

      if (isRejectCommand(data.command)) {
        if (!Number.isInteger(data.responseCode)) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'Reject command requires responseCode',
          });
        } else if (data.responseCode < 400 || data.responseCode > 699) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'Reject command requires a failure responseCode (400-699)',
          });
        }
      }
    } else if (node.type === 'event') {
      const eventName = normalizeEventName(data.event);

      if (eventName === 'Incoming') {
        const incomingMatchMode = normalizeIncomingMatchMode(data.matchMode, data.number);

        if (incomingMatchMode === 'caller_number' && (!data.number || data.number.trim() === '')) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'Incoming event requires a caller number when caller filter is enabled',
          });
        }

        if (!data.timeout || data.timeout <= 0) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'Incoming event requires a positive timeout value',
          });
        }
      }

      if (eventName === 'Timeout') {
        if (!data.timeout || data.timeout <= 0) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: 'Timeout event requires a positive timeout value',
          });
        }
      }
    } else if (isPhoneNodeType(node.type)) {
      if (!data.dn || data.dn.trim() === '') {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_NODE_TITLE} requires Number`,
        });
      } else {
        const dn = data.dn.trim();
        claimValidationDN(usedDNs, dn, node.id, errors);
      }
      validateLocalEndpoint(node, data, errors);
    } else if (isTrunkNodeType(node.type)) {
      validateLocalEndpoint(node, data, errors);
    } else if (isPoolNodeType(node.type)) {
      if (!isTrunkPoolNodeType(node.type)) {
        const startDn = getStringValue(data.startDn);
        const endDn = getStringValue(data.endDn);
        if (!startDn || !endDn) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_POOL_TITLE} requires start and end DN`,
        });
      } else if (!isNumericString(startDn) || !isNumericString(endDn)) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_POOL_TITLE} DN range must be numeric`,
        });
      } else if (Number.parseInt(endDn, 10) < Number.parseInt(startDn, 10)) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_POOL_TITLE} end DN must be greater than or equal to start DN`,
        });
      } else {
        const start = Number.parseInt(startDn, 10);
        const end = Number.parseInt(endDn, 10);
        const rangeSize = end - start + 1;
        if (rangeSize > MAX_START_POOL_DN_RANGE) {
          errors.push({
            type: 'required-field',
            nodeId: node.id,
            message: `${START_POOL_TITLE} range is too large`,
          });
        } else {
          const width = startDn.length;
          for (let dn = start; dn <= end; dn += 1) {
            claimValidationDN(usedDNs, String(dn).padStart(width, '0'), node.id, errors);
          }
        }
      }
      }

      if (getPositiveInteger(data.cps) <= 0) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_POOL_TITLE} requires CPS greater than 0`,
        });
      }
      if (getPositiveInteger(data.maxCall) <= 0) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_POOL_TITLE} requires MAX_CALL greater than 0`,
        });
      } else if (getPositiveInteger(data.maxCall) > MAX_START_POOL_CALLS) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_POOL_TITLE} MAX_CALL is too large`,
        });
      }
      if (getPositiveInteger(data.concurrencyCall) <= 0) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_POOL_TITLE} requires CONCURRENCY_CALL greater than 0`,
        });
      } else if (getPositiveInteger(data.concurrencyCall) > MAX_START_POOL_CONCURRENCY) {
        errors.push({
          type: 'required-field',
          nodeId: node.id,
          message: `${START_POOL_TITLE} CONCURRENCY_CALL is too large`,
        });
      }
      validateLocalEndpoint(node, data, errors);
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
  errors: ValidationError[]
) {
  const existingNodeID = usedDNs.get(dn);
  if (existingNodeID && existingNodeID !== nodeId) {
    errors.push({
      type: 'required-field',
      nodeId,
      message: `DN ${dn} must be unique`,
    });
    return;
  }

  usedDNs.set(dn, nodeId);
}

function isNumericString(value: string): boolean {
  return /^\d+$/.test(value);
}

function validateLocalEndpoint(node: Node, data: Record<string, unknown>, errors: ValidationError[]) {
  if (data.useCustomLocalEndpoint !== true) {
    return;
  }

  const localPort = getPositiveInteger(data.localPort);
  if (localPort < 1 || localPort > 65535) {
    errors.push({
      type: 'required-field',
      nodeId: node.id,
      message: 'Local port must be between 1 and 65535',
    });
  }
}

function hasEffectivePbx(data: Record<string, unknown>, options: ScenarioValidationOptions): boolean {
  if (getStringValue(data.pbxHost)) {
    return true;
  }

  const selectedId = getStringValue(data.pbxInstanceId) || getStringValue(data.serverId);
  const pbxInstances = options.pbxInstances ?? [];
  const selectedInstance = selectedId
    ? pbxInstances.find((instance) => instance.id === selectedId)
    : undefined;

  if (selectedInstance) {
    return Boolean(selectedInstance.host.trim());
  }

  return pbxInstances.filter((instance) => instance.host.trim()).length === 1;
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

  return (command === 'MakeCall' || command === 'BlindTransfer') && number !== '';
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

function getPbxRequiredMessage(node: Node): string {
  const startNodeReference = getStartNodeReference(node);
  return `${startNodeReference ?? START_NODE_TITLE} requires PBX setting`;
}

export function validatePbxRequirements(
  nodes: Node[],
  edges: Edge[],
  options: ScenarioValidationOptions = {}
): ValidationError[] {
  const { assignedInstanceIds } = resolveInstanceAssignments(nodes, edges);
  const instanceIdsRequiringPbx = new Set<string>();

  nodes.forEach((node) => {
    if (
      isStartSourceNodeType(node.type) &&
      isRegisterEnabled(node.data as Record<string, unknown>)
    ) {
      instanceIdsRequiringPbx.add(node.id);
      return;
    }

    if (isPbxRoutedCommand(node)) {
      const assignedInstanceId = assignedInstanceIds.get(node.id);
      if (assignedInstanceId) {
        instanceIdsRequiringPbx.add(assignedInstanceId);
      }
    }
  });

  const missingPbxNodes = nodes
    .filter(
      (node) =>
        isStartSourceNodeType(node.type) &&
        instanceIdsRequiringPbx.has(node.id)
    )
    .filter((node) => !hasEffectivePbx(node.data as Record<string, unknown>, options));

  return missingPbxNodes
    .map((node) => ({
      type: 'required-field',
      nodeId: node.id,
      message: getPbxRequiredMessage(node),
    }));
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

  errors.push(...detectCycles(nodes, edges));
  errors.push(...detectIsolatedNodes(nodes, edges));
  errors.push(...validateInstanceAssignments(nodes, edges));
  errors.push(...validateRequiredFields(nodes));
  errors.push(...validatePbxRequirements(nodes, edges, options));

  return errors;
}
