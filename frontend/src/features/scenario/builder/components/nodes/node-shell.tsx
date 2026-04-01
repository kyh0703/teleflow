import { type ReactNode } from 'react';
import { Position, useConnection } from '@xyflow/react';
import { Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { LimitHandle } from '../limit-handle';
import { type NodeCategoryTone, NODE_CATEGORY_THEMES } from '../../lib/node-category-theme';
import { useDelete } from '../../hooks/use-delete';

type NodeStatus = 'running' | 'completed' | 'failed' | 'error' | null;

interface NodeShellProps {
  nodeId: string;
  title: string;
  icon: ReactNode;
  tone?: NodeCategoryTone;
  headerBadge?: ReactNode;
  selected?: boolean;
  status?: NodeStatus;
  summary?: ReactNode;
  children?: ReactNode;
  showTargetHandle?: boolean;
}

function getStatusBadge(status: NodeStatus) {
  switch (status) {
    case 'running':
      return {
        label: 'Running',
        className: 'border-amber-200 bg-amber-50 text-amber-700',
      };
    case 'completed':
      return {
        label: 'Done',
        className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
      };
    case 'failed':
    case 'error':
      return {
        label: 'Issue',
        className: 'border-rose-200 bg-rose-50 text-rose-700',
      };
    default:
      return null;
  }
}

function getRingClassName(status: NodeStatus) {
  switch (status) {
    case 'running':
      return 'ring-2 ring-amber-200';
    case 'completed':
      return 'ring-2 ring-emerald-200';
    case 'failed':
    case 'error':
      return 'ring-2 ring-rose-200';
    default:
      return '';
  }
}

const invisibleHandleClassName =
  '!h-3 !w-3 !border-2 !border-background !bg-slate-500 transition-colors';
const selectedShellClassName = 'border-dashed border-slate-300 dark:border-slate-700';

export function NodeShell({
  nodeId,
  title,
  icon,
  tone,
  headerBadge,
  selected = false,
  status = null,
  summary,
  children,
  showTargetHandle = true,
}: NodeShellProps) {
  const statusBadge = getStatusBadge(status);
  const hasBody = Boolean(summary) || Boolean(children);
  const connection = useConnection();
  const { deleteSelected } = useDelete();
  const connectionNodeId = connection.fromNode?.id ?? null;
  const isConnecting = connection.inProgress;
  const isSourceNode = connectionNodeId === nodeId;
  const isTarget = isConnecting && connectionNodeId !== nodeId;
  const toneTheme = tone ? NODE_CATEGORY_THEMES[tone] : null;
  const targetHandleClassName = cn(
    invisibleHandleClassName,
    isTarget && '!bg-blue-500'
  );
  const sourceHandleClassName = cn(
    invisibleHandleClassName,
    isSourceNode && '!bg-slate-700'
  );

  return (
    <div
      data-testid="node-shell"
      className={cn(
        'relative min-w-[220px] rounded-[18px] border border-border bg-card text-left shadow-[0_1px_2px_rgba(15,23,42,0.06),0_10px_28px_rgba(15,23,42,0.06)] transition-[box-shadow,border-color,transform] duration-150',
        toneTheme?.shellClass,
        selected && selectedShellClassName,
        getRingClassName(status),
        isTarget && 'border-blue-400 ring-2 ring-blue-200',
        isSourceNode && 'border-slate-400'
      )}
    >
      {showTargetHandle && (
        <LimitHandle
          type="target"
          position={Position.Left}
          id="target"
          connectionCount={1}
          className={targetHandleClassName}
          isConnectable={!isConnecting || isTarget}
          isConnectableStart={false}
        />
      )}
      <LimitHandle
        type="source"
        position={Position.Right}
        id="source"
        connectionCount={1}
        className={sourceHandleClassName}
        isConnectable={!isConnecting || isSourceNode}
        isConnectableEnd={false}
      />

      <div className="relative z-10 mx-3 my-2 rounded-[14px]">
        <div
          data-testid="node-shell-header"
          className={cn(
            'px-4 py-2',
            hasBody && 'border-b border-border/80',
            toneTheme?.shellDividerClass
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                data-testid="node-shell-icon"
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700 transition-colors',
                  toneTheme?.iconClass,
                  selected && !toneTheme && 'border-primary/30 bg-primary/10 text-primary'
                )}
              >
                {icon}
              </div>
              <div className="min-w-0 truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                {title}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {headerBadge}
              {statusBadge ? (
                <Badge
                  variant="outline"
                  className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[10px]', statusBadge.className)}
                >
                  {statusBadge.label}
                </Badge>
              ) : null}
              <button
                type="button"
                data-testid="node-shell-delete"
                aria-label="Delete node"
                title="Delete"
                className={cn(
                  'nodrag nopan inline-flex h-6 w-6 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors',
                  selected
                    ? 'hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600'
                    : 'cursor-default opacity-55'
                )}
                disabled={!selected}
                onMouseDown={(event) => {
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  if (!selected) {
                    return;
                  }
                  deleteSelected();
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {summary ? (
          <div className="px-4 py-3">
            <div className="min-w-0 text-xs leading-5 text-muted-foreground">{summary}</div>
          </div>
        ) : null}

        {children ? (
          <div
            className={cn(
              'px-4 py-3',
              summary && 'border-t border-border/70',
              toneTheme?.shellDividerClass
            )}
          >
            {children}
          </div>
        ) : null}
      </div>
    </div>
  );
}
