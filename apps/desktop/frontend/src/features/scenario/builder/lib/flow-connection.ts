import {
  getSmoothStepPath,
  getStraightPath,
  MarkerType,
  Position,
  type Connection,
  type Edge,
  type GetSmoothStepPathParams,
} from '@xyflow/react';
import type { BranchEdgeData } from '../types/scenario';
import { buildFlowEdgeID } from './flow-ids';

const bendRadius = 16;
const laneClearance = 72;

export function getBranchPath(points: GetSmoothStepPathParams, failure: boolean) {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = points;
  if (sourcePosition !== Position.Right || targetPosition !== Position.Left) {
    return getSmoothStepPath({ ...points, borderRadius: bendRadius });
  }

  const gap = targetX - sourceX;
  if (gap > 0) {
    if (sourceY === targetY) return getStraightPath(points);
    return getSmoothStepPath({
      ...points,
      offset: 0,
      borderRadius: bendRadius,
      centerX: (sourceX + targetX) / 2 - (failure ? Math.min(18, gap / 6) : 0),
    });
  }

  const room = Math.abs(targetY - sourceY) / 2 - laneClearance;
  const centerY =
    room >= 0
      ? (sourceY + targetY) / 2 + (failure ? Math.min(18, room) : 0)
      : failure
        ? Math.max(sourceY, targetY) + laneClearance
        : Math.min(sourceY, targetY) - laneClearance;
  return getSmoothStepPath({ ...points, centerY, offset: bendRadius * 2, borderRadius: bendRadius });
}

export const branchEdgeOptions = {
  type: 'branch',
  markerEnd: { type: MarkerType.ArrowClosed, width: 10, height: 10, color: null },
};

export function isFailureEdge(edge: Edge) {
  return edge.sourceHandle === 'failure' || edge.data?.branchType === 'failure';
}

export function buildBranchEdge(connection: Pick<Connection, 'source' | 'target'> & Partial<Connection>): Edge {
  const failure = connection.sourceHandle === 'failure';
  return {
    ...branchEdgeOptions,
    ...connection,
    sourceHandle: failure ? 'failure' : 'source',
    targetHandle: connection.targetHandle ?? 'target',
    id: buildFlowEdgeID(connection.source, connection.target),
    data: { branchType: failure ? 'failure' : 'success' } satisfies BranchEdgeData,
  };
}
