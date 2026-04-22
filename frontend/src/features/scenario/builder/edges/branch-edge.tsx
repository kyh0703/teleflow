import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';
import { useExecutionEdgeAnimations } from '@/features/execution/store/execution-store';
import type { BranchEdgeData } from '../types/scenario';
import { useDelete } from '../hooks/use-delete';
import { BuilderDeleteContextMenu } from '../components/builder-delete-context-menu';

export const BRANCH_EDGE_COLORS = {
  default: '#5b76fe',
  selected: '#2a41b6',
  failure: '#600000',
  failureLabelBackground: '#fbd4d4',
  failureLabelText: '#600000',
  labelText: '#ffffff',
} as const;

export function BranchEdge({
  id,
  selected,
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
  const color = selected
    ? BRANCH_EDGE_COLORS.selected
    : branchType === 'failure'
      ? BRANCH_EDGE_COLORS.failure
      : BRANCH_EDGE_COLORS.default;
  const strokeDasharray = selected ? '6 4' : branchType === 'failure' ? '6 6' : undefined;
  const strokeWidth = selected ? 2.5 : 1.5;
  const label = edgeData?.condition ?? (branchType === 'failure' ? 'failure' : undefined);
  const labelBackground = branchType === 'failure' ? BRANCH_EDGE_COLORS.failureLabelBackground : color;
  const labelTextColor = branchType === 'failure' ? BRANCH_EDGE_COLORS.failureLabelText : BRANCH_EDGE_COLORS.labelText;
  const flowStrokeDasharray = selected ? '8 10' : branchType === 'failure' ? '6 12' : '8 14';
  const flowStrokeWidth = selected ? strokeWidth + 0.75 : strokeWidth + 0.9;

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
              background: labelBackground,
              color: labelTextColor,
            }}
            className="nodrag nopan absolute rounded px-1 py-0.5 text-[10px] font-semibold shadow-sm"
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
      {edgeAnimations.map((animation) => (
        <path
          key={animation.id}
          data-testid="branch-edge-active-stream"
          d={path}
          fill="none"
          stroke={color}
          strokeWidth={flowStrokeWidth}
          strokeDasharray={flowStrokeDasharray}
          strokeLinecap="round"
          opacity="0.95"
        >
          <animate
            attributeName="stroke-dashoffset"
            from="22"
            to="0"
            dur={`${animation.duration / 1000}s`}
            repeatCount="indefinite"
          />
        </path>
      ))}
    </>
  );
}

export const edgeTypes = {
  branch: BranchEdge,
};
