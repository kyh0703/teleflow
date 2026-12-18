import type { ReactNode } from 'react';
import { Position, useConnection } from '@xyflow/react';
import { CircleCheck, CircleOff, CircleX, LoaderCircle, Pin, StickyNote, TriangleAlert } from 'lucide-react';
import type { NodeProgress } from '@/features/execution/store/execution-store';
import type { NodeExecutionStatus } from '@/features/execution/types/execution';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { LimitHandle } from '../limit-handle';
import { NODE_CATEGORY_THEMES, type NodeCategoryTone } from '../../lib/node-category-theme';
import { useCanvasMode } from '../../store/canvas-mode';
import { useFlowEditorValidationErrors } from '../../store/flow-editor-context';
import { nodeMessages } from './node-messages';

interface NodeShellProps {
  nodeId: string;
  data: Record<string, unknown>;
  title: string;
  icon: ReactNode;
  tone: NodeCategoryTone;
  selected?: boolean;
  status?: NodeExecutionStatus | null;
  statusLabel?: string;
  progress?: NodeProgress;
  summary: string;
  detail?: string;
  description?: string;
  showTargetHandle?: boolean;
}

const headerTints = {
  sipInstance: 'bg-[var(--flow-phone)]/60',
  command: 'bg-[var(--flow-command)]/60',
  event: 'bg-[var(--flow-event)]/60',
};

const statusStyles = {
  running: { icon: LoaderCircle, border: 'border-[var(--flow-active)] outline-4 outline-[var(--flow-active-ring)]', badge: 'bg-[var(--flow-active-bg)] text-[var(--flow-active-text)]' },
  interrupted: { icon: CircleOff, border: 'border-input', badge: 'bg-muted text-muted-foreground' },
  completed: { icon: CircleCheck, border: 'border-[var(--flow-success-border)]', badge: 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]' },
  failed: { icon: CircleX, border: 'border-[var(--flow-failure-border)]', badge: 'bg-[var(--flow-failure-bg)] text-[var(--flow-failure-text)]' },
  error: { icon: TriangleAlert, border: 'border-[var(--flow-failure-border)]', badge: 'bg-[var(--flow-failure-bg)] text-[var(--flow-failure-text)]' },
};

const handleClass = '!z-20 !size-3 !rounded-full !border-2 !border-card !bg-[var(--flow-edge)] after:absolute after:-inset-2 hover:!bg-primary';

export function NodeShell({
  nodeId, data, title, icon, tone, selected, status, statusLabel, progress, summary, detail, description, showTargetHandle = true,
}: NodeShellProps) {
  const { locale } = useI18n();
  const copy = nodeMessages[locale];
  const { readOnly, zoom } = useCanvasMode();
  const overview = zoom < 0.7;
  const errors = useFlowEditorValidationErrors();
  const issues = errors.length && !readOnly ? errors.filter(error => error.nodeId === nodeId) : undefined;
  const issue = issues?.[0];
  const state = issue ? 'error' : status === 'running' && progress?.active === 0 ? 'interrupted'
    : status && status !== 'pending' ? status : null;
  const tooltip = issue ? issues?.map(error => error.message).join('\n') : progress
    ? `${copy.status.running} ${progress.active} · ${copy.processed} ${progress.processed} · ${copy.status.failed} ${progress.failed}`
    : undefined;
  const style = state && statusStyles[state];
  const sourceId = useConnection(connection => connection.fromNode?.id ?? null);
  const source = !readOnly && sourceId === nodeId;
  const target = !readOnly && sourceId !== null && sourceId !== nodeId && showTargetHandle;
  const handle = cn(handleClass, readOnly && '!invisible !pointer-events-none');
  const theme = NODE_CATEGORY_THEMES[tone];
  const disabled = data.disabled === true;
  const note = typeof data.editorNote === 'string' && data.editorNote.trim();

  return (
    <div
      data-testid="node-shell"
      data-execution-status={state ?? 'idle'}
      aria-current={state === 'running' ? 'step' : undefined}
      className={cn(
        'flow-node relative flex h-[92px] w-[184px] flex-col rounded-xl border bg-card/95 text-left text-card-foreground',
        style?.border ?? 'border-input',
        disabled && 'border-dashed',
        (selected || target || source) && 'outline-2 outline-offset-2 outline-primary',
      )}
      title={description}
    >
      {showTargetHandle && (
        <LimitHandle
          type="target" position={Position.Left} id="target" connectionCount={1}
          className={cn(handle, target && '!bg-primary')}
          isConnectable={!readOnly && !source} isConnectableStart={false} isConnectableEnd={!readOnly}
        />
      )}
      <LimitHandle
        type="source" position={Position.Right} id="source" connectionCount={1}
        title={copy.success}
        className={cn(handle, showTargetHandle && '!bg-[var(--flow-success)]', source && '!bg-primary')}
        isConnectable={!readOnly && (sourceId === null || source)} isConnectableStart={!readOnly} isConnectableEnd={false}
      />
      {showTargetHandle && (
        <LimitHandle
          type="source" position={Position.Right} id="failure" connectionCount={1}
          title={copy.failure}
          className={cn(handle, '!top-[80%] !rounded-sm !bg-[var(--flow-failure)]', disabled && '!invisible !pointer-events-none')}
          isConnectable={!readOnly && !disabled && (sourceId === null || source)}
          isConnectableStart={!readOnly && !disabled} isConnectableEnd={false}
        />
      )}
      <div className={cn(
        'flex shrink-0 items-center gap-1.5 rounded-t-[inherit] border-b border-border/60 px-2.5',
        headerTints[tone], theme.paletteTitleClass, overview ? 'h-10' : 'h-9',
      )}>
        <span className={cn('grid size-6 shrink-0 place-items-center rounded-lg', theme.paletteItemClass)} aria-hidden="true">{icon}</span>
        <span className={cn('min-w-0 flex-1 truncate font-semibold', overview ? 'text-[15px]' : 'text-[13px]', disabled && 'line-through')} title={title}>
          {title}
        </span>
        {data.editorPinned === true && <span title={copy.panel.pinned} aria-label={copy.panel.pinned} role="img"><Pin className="size-3.5" /></span>}
        {note && <span title={note} aria-label={`${copy.panel.note}: ${note}`} role="img"><StickyNote className="size-3.5" /></span>}
        {disabled && <span title={copy.panel.disabled} aria-label={copy.panel.disabled} role="img"><CircleOff className="size-3.5" /></span>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-center gap-0.5 px-3 tabular-nums">
        <span className={cn('truncate font-medium leading-[18px]', overview ? 'text-[15px]' : 'text-[13px]')} title={summary}>{summary}</span>
        {style && state ? (
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] leading-[18px] font-semibold" role="status" title={tooltip}>
            <span className={cn('inline-flex min-w-0 items-center gap-1 rounded-md px-1.5', style.badge)}>
              <style.icon className={cn('size-3 shrink-0', state === 'running' && 'motion-safe:animate-spin')} aria-hidden="true" />
              <span className="truncate">{issue?.message ?? statusLabel ?? copy.status[state]}</span>
              {issues && issues.length > 1 && <span className="shrink-0">+{issues.length - 1}</span>}
            </span>
            {!issue && progress && (
              <span className={cn('shrink-0', progress.failed ? 'text-destructive' : 'text-muted-foreground')}>
                {copy.processed} {progress.processed}
              </span>
            )}
          </span>
        ) : !overview && detail ? (
          <span className="truncate text-xs leading-[18px] text-muted-foreground" title={detail}>{detail}</span>
        ) : null}
      </div>
    </div>
  );
}
