import { v4 as uuidv4 } from 'uuid';

export function createFlowNodeID(): string {
  return uuidv4();
}

export function buildFlowEdgeID(source: string, target: string): string {
  return `${source}-${target}`;
}
