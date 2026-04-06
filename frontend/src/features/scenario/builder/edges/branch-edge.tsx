import { useEffect } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';
import {
  useExecutionActions,
  useExecutionEdgeAnimations,
} from '@/features/execution/store/execution-store';
import type { BranchEdgeData } from '../types/scenario';
import { useDelete } from '../hooks/use-delete';
import { BuilderDeleteContextMenu } from '../components/builder-delete-context-menu';

export function BranchEdge({
  id,
  selected,
  source,
  target,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  data,
  markerEnd,
  markerStart,
  style,
}: EdgeProps) {
  const edgeAnimations = useExecutionEdgeAnimations(id);
  const { removeEdgeAnimation } = useExecutionActions();
  const { deleteEdge } = useDelete();
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const edgeData = data as BranchEdgeData | undefined;
  const branchType = edgeData?.branchType;
  const color = selected ? '#0ea5e9' : branchType === 'failure' ? '#e7a7b3' : '#cbd5e1';
  const strokeDasharray = selected ? '6 4' : branchType === 'failure' ? '6 6' : undefined;
  const strokeWidth = selected ? 2.5 : 1.5;
  const label = edgeData?.condition ?? (branchType === 'failure' ? 'failure' : undefined);

  useEffect(() => {
    if (edgeAnimations.length === 0) {
      return;
    }

    const timers = edgeAnimations.map((animation) =>
      setTimeout(() => {
        removeEdgeAnimation(animation.id);
      }, animation.duration)
    );

    return () => {
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [edgeAnimations, removeEdgeAnimation]);

  return (
    <>
      <BuilderDeleteContextMenu onDelete={() => deleteEdge(id)}>
        <g data-testid="branch-edge-context-trigger">
          <BaseEdge
            id={id}
            path={path}
            markerStart={markerStart}
            markerEnd={markerEnd}
            style={{
              ...style,
              stroke: color,
              strokeWidth,
              strokeDasharray,
              strokeLinecap: 'round',
            }}
          />
          <path
            d={path}
            fill="none"
            stroke="transparent"
            strokeWidth="16"
            className="cursor-context-menu"
          />
        </g>
      </BuilderDeleteContextMenu>
      {!selected && label ? (
        <EdgeLabelRenderer>
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY - 10}px)`,
              background: color,
            }}
            className="nodrag nopan absolute rounded px-1 py-0.5 text-[10px] font-semibold text-slate-950 shadow-sm"
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
      {edgeAnimations.map((animation) => (
        <circle key={animation.id} r="4" fill={color} opacity="0.95">
          <animateMotion
            dur={`${animation.duration / 1000}s`}
            path={path}
            fill="remove"
          />
        </circle>
      ))}
    </>
  );
}

export const edgeTypes = {
  branch: BranchEdge,
};
