import type { Node } from '@xyflow/react';
import { isStartSourceNodeType } from '../types/scenario';

export const LOCAL_ENDPOINT_MODES = ['auto', 'manual'] as const;
export type LocalEndpointMode = (typeof LOCAL_ENDPOINT_MODES)[number];

export function getLocalEndpointMode(data: Record<string, unknown>): LocalEndpointMode {
  return data.useCustomLocalEndpoint === true ? 'manual' : 'auto';
}

function hasLocalPortValue(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim() !== '';
  }

  return value !== null && value !== undefined;
}

export function normalizeLocalEndpointData<T extends Record<string, unknown>>(data: T): T {
  if (data.useCustomLocalEndpoint !== true || hasLocalPortValue(data.localPort)) {
    return data;
  }

  return {
    ...data,
    useCustomLocalEndpoint: false,
    localIp: '',
    localPort: '',
  };
}

export function normalizeLocalEndpointNodes<T extends Node>(nodes: T[]): T[] {
  return nodes.map((node) => {
    if (!isStartSourceNodeType(node.type)) {
      return node;
    }

    return {
      ...node,
      data: normalizeLocalEndpointData(node.data),
    };
  });
}
