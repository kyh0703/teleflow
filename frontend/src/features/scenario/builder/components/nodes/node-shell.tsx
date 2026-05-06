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
    case 'running':
      return {
        label: 'Active',
        className: 'border-[var(--flow-active-border)] bg-[var(--flow-active-bg)] text-[var(--flow-active-text)]',
      };
    case 'completed':
      return {
        label: 'Done',
        className: 'border-[var(--flow-success-border)] bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]',
      };
    case 'failed':
    case 'error':
      return {
        label: 'Issue',
        className: 'border-[var(--flow-failure-border)] bg-[var(--flow-failure-bg)] text-[var(--flow-failure-text)]',
      };
    default:
      return null;
  }
}

function getRingClassName(status: NodeStatus) {
  switch (status) {
    case 'running':
      return 'border-[var(--flow-active)] ring-4 ring-[var(--flow-active-ring)] shadow-[0_0_0_1px_var(--flow-active),0_0_28px_var(--flow-active-glow)]';
    case 'completed':
      return 'border-[var(--flow-success-border)] ring-2 ring-[var(--flow-success-ring)] shadow-[0_0_0_1px_var(--flow-success-border)]';
    case 'failed':
    case 'error':
      return 'border-[var(--flow-failure-border)] ring-2 ring-[var(--flow-failure-ring)] shadow-[0_0_0_1px_var(--flow-failure-border)]';
    default:
      return '';
  }
}

const invisibleHandleClassName =
  '!h-3 !w-3 !rounded-full !border-0 !bg-[#6e6e73] transition-colors';
const selectedShellClassName =
  'border-primary/55 bg-primary/[0.08] ring-2 ring-primary/20 dark:border-primary/50 dark:bg-primary/12 dark:ring-primary/30';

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
    isTarget && '!bg-primary'
  );
  const sourceHandleClassName = cn(
    invisibleHandleClassName,
    isSourceNode && '!bg-[#6e6e73]'
  );

  return (
    <BuilderDeleteContextMenu onDelete={() => deleteNode(nodeId)}>
      <div
        data-testid="node-shell"
        data-execution-status={status ?? 'idle'}
        className={cn(
          'relative min-w-[228px] rounded-lg border border-border bg-card text-left shadow-[rgba(0,0,0,0.22)_3px_5px_30px_0px] backdrop-blur-sm transition-[box-shadow,border-color,transform] duration-150 dark:bg-[#242426]',
          toneTheme?.shellClass,
          selected && selectedShellClassName,
          getRingClassName(status),
          isTarget && 'border-primary ring-2 ring-primary/20',
          isSourceNode && 'border-[#6e6e73]'
        )}
      >
        {status === 'running' ? (
          <div
            data-testid="node-running-pulse"
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1 rounded-[0.7rem] border border-[var(--flow-active)] opacity-80 shadow-[0_0_24px_var(--flow-active-glow)] animate-pulse"
          />
        ) : null}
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

        <div className="relative z-10 mx-3 my-2 rounded-lg">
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
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-[#fafafc] text-[#6e6e73] transition-colors dark:bg-[#2a2a2d] dark:text-white/72',
                    toneTheme?.iconClass,
                    selected && !toneTheme && 'border-primary/30 bg-primary/10 text-[var(--accent-text)]'
                  )}
                >
                  {icon}
                </div>
                <div className="min-w-0 truncate text-[11px] font-semibold text-muted-foreground">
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
