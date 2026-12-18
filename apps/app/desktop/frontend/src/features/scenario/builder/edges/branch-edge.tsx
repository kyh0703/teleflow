import { useMemo, type ReactElement } from 'react';
import { BaseEdge, type EdgeProps } from '@xyflow/react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useExecutionEdgeAnimations } from '@/features/execution/store/execution-store';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { BuilderDeleteContextMenu } from '../components/builder-delete-context-menu';
import { nodeMessages } from '../components/nodes/node-messages';
import { getBranchPath } from '../lib/flow-connection';
import { useCanvasMode } from '../store/canvas-mode';
import { useFlowEditorActions } from '../store/flow-editor-context';

export const BRANCH_EDGE_COLORS = {
  default: 'var(--flow-edge)',
  selected: 'var(--primary)',
  failure: 'var(--flow-failure)',
} as const;

function EdgeMenu({ id, children }: { id: string; children: ReactElement }) {
  const { removeEdge } = useFlowEditorActions();
  return <BuilderDeleteContextMenu onDelete={() => removeEdge(id)}>{children}</BuilderDeleteContextMenu>;
}

export function BranchEdge({
  id,
  selected,
  deletable,
  sourceHandleId,
  interactionWidth,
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
  const { locale } = useI18n();
  const { readOnly, zoom, onInsert } = useCanvasMode();
  const animations = useExecutionEdgeAnimations(id);
  const failure = data?.branchType === 'failure' || sourceHandleId === 'failure';
  const [path, x, y] = useMemo(
    () => getBranchPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition }, failure),
    [sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, failure],
  );
  const color = failure ? BRANCH_EDGE_COLORS.failure : selected ? BRANCH_EDGE_COLORS.selected : 'var(--flow-success)';
  const condition = typeof data?.condition === 'string' && data.condition.trim();
  const outcome = failure ? nodeMessages[locale].failure : nodeMessages[locale].success;
  const label = condition ? (failure ? `${outcome} · ${condition}` : condition) : outcome;
  const labelWidth =
    targetX > sourceX && Math.abs(targetY - sourceY) < 128
      ? Math.min(132, Math.max(32, 2 * Math.min(x - sourceX, targetX - x)))
      : 132;
  const insertLabel = locale === 'ko' ? '구성 요소 삽입' : 'Insert component';
  const size = Math.min(34, Math.max(18, 24 / zoom));

  const edge = (
    <g className="group/branch" data-testid="branch-edge-context-trigger">
      <path
        d={path}
        fill="none"
        pointerEvents="none"
        stroke={failure && !selected ? 'var(--flow-failure-ring)' : 'var(--flow-active-ring)'}
        strokeLinecap="round"
        strokeWidth={8}
        vectorEffect="non-scaling-stroke"
        className={
          selected || animations.length
            ? undefined
            : 'opacity-0 transition-opacity group-hover/branch:opacity-60 [g:focus-within_&]:opacity-100'
        }
      />
      <BaseEdge
        id={id}
        path={path}
        markerStart={markerStart}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth ?? Math.min(36, 20 / zoom)}
        vectorEffect="non-scaling-stroke"
        style={{
          ...style,
          stroke: color,
          strokeWidth: selected ? 2.5 : 1.6,
          strokeDasharray: failure ? '6 5' : undefined,
          strokeLinecap: 'round',
          strokeOpacity: animations.length ? 0.6 : 1,
        }}
      />
      {animations.map((animation) => (
        <path
          key={animation.id}
          data-testid="branch-edge-active-stream"
          d={path}
          fill="none"
          pointerEvents="none"
          stroke={failure ? color : 'var(--flow-active)'}
          strokeWidth={selected ? 3.75 : 3}
          strokeLinecap="round"
          pathLength={10}
          strokeDasharray="1.6 8.4"
          style={{ animation: `dashdraw ${animation.duration}ms linear infinite` }}
        />
      ))}
      {(zoom >= 0.55 || selected || failure || condition) && (
        <foreignObject
          pointerEvents="none"
          x={x - labelWidth / 2}
          y={y > Math.max(sourceY, targetY) ? y + 20 : y - 40}
          width={labelWidth}
          height={22}
        >
          <div
            className={cn(
              'mx-auto w-fit max-w-full truncate rounded-full border px-1.5 text-[10px] leading-[18px] font-semibold select-none',
              failure
                ? 'border-[var(--flow-failure-border)] bg-[var(--flow-failure-bg)] text-[var(--flow-failure-text)]'
                : 'border-[var(--flow-success-border)] bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]',
            )}
          >
            {label}
          </div>
        </foreignObject>
      )}
      {!readOnly && (
        <foreignObject
          x={x - size / 2}
          y={y - size / 2}
          width={size}
          height={size}
          pointerEvents="auto"
          className={cn('overflow-visible', !selected && zoom < 0.55 && 'opacity-0 group-hover/branch:opacity-100 [g:focus-within_&]:opacity-100')}
        >
          <Button
            type="button"
            variant="ghost"
            size="custom"
            title={`${outcome} · ${insertLabel}`}
            aria-label={insertLabel}
            aria-description={outcome}
            aria-haspopup="dialog"
            className={cn(
              'nodrag nopan grid size-full cursor-pointer place-items-center rounded-full border bg-card shadow-sm transition-colors hover:border-primary hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              failure ? 'border-[var(--flow-failure-border)] text-destructive' : 'border-[var(--flow-success-border)] text-[var(--flow-success-text)]',
            )}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (event.clientX || event.clientY) {
                onInsert(id, { x: event.clientX, y: event.clientY });
              } else {
                const rect = event.currentTarget.getBoundingClientRect();
                onInsert(id, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
              }
            }}
          >
            <Plus aria-hidden="true" className="!static size-3/5" />
          </Button>
        </foreignObject>
      )}
    </g>
  );

  return readOnly || deletable === false ? edge : <EdgeMenu id={id}>{edge}</EdgeMenu>;
}

export const edgeTypes = {
  branch: BranchEdge,
};
