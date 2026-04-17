import { type ReactNode } from 'react';
import { Position, useConnection } from '@xyflow/react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { LimitHandle } from '../limit-handle';
import { type NodeCategoryTone, NODE_CATEGORY_THEMES } from '../../lib/node-category-theme';
import { useDelete } from '../../hooks/use-delete';
import { BuilderDeleteContextMenu } from '../builder-delete-context-menu';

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
  '!h-3 !w-3 !rounded-full !border-0 !bg-slate-500 transition-colors';
const selectedShellClassName =
  'border-dashed border-primary/55 bg-primary/[0.08] ring-2 ring-primary/20 dark:border-primary/45 dark:bg-primary/12 dark:ring-primary/30';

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
  const { deleteNode } = useDelete();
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
    <BuilderDeleteContextMenu onDelete={() => deleteNode(nodeId)}>
      <div
        data-testid="node-shell"
        className={cn(
          'relative min-w-[228px] rounded-[18px] border border-white/80 bg-[linear-gradient(180deg,rgba(255,255,255,0.98),rgba(250,250,248,0.92))] text-left shadow-[0_12px_34px_rgba(28,28,30,0.08)] backdrop-blur-sm transition-[box-shadow,border-color,transform] duration-150 dark:border-white/8 dark:bg-[linear-gradient(180deg,rgba(27,33,48,0.96),rgba(20,26,37,0.96))] dark:shadow-[0_16px_40px_rgba(0,0,0,0.24)]',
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

        <div className="relative z-10 mx-3 my-2 rounded-[10px]">
          <div
            data-testid="node-shell-header"
            className={cn(
              'px-4 py-2.5',
              hasBody && 'border-b border-border/80',
              toneTheme?.shellDividerClass
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <div
                  data-testid="node-shell-icon"
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] border border-black/5 bg-white/85 text-[#555a6a] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] transition-colors dark:border-white/10 dark:bg-white/5 dark:text-slate-200',
                    toneTheme?.iconClass,
                    selected && !toneTheme && 'border-primary/30 bg-primary/10 text-primary'
                  )}
                >
                  {icon}
                </div>
                <div className="min-w-0 truncate text-[11px] font-semibold tracking-[0.08em] text-muted-foreground">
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
    </BuilderDeleteContextMenu>
  );
}
