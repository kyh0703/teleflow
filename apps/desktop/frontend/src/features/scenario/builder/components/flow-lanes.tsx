import { useRef, useState, type PointerEvent } from 'react';
import { ViewportPortal, useReactFlow, type XYPosition } from '@xyflow/react';
import { ChevronDown, ChevronRight, GripVertical, LocateFixed, Pencil, PhoneIncoming, PhoneOutgoing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/provider';
import type { NodeProgress } from '@/features/execution/store/execution-store';
import { poolRoleMessages } from '../lib/pool-role-messages';
import type { Lane } from '../lib/lane-layout';

interface FlowLanesProps {
  lanes: Lane[];
  collapsed: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onMove: (id: string, delta: XYPosition) => void;
  onRename: (id: string, label: string) => void;
  onFocus?: (nodeId: string) => void;
  progress?: Readonly<Record<string, NodeProgress>>;
  readOnly: boolean;
}

const labels = {
  en: {
    lane: 'Lane',
    collapse: 'Collapse lane',
    expand: 'Expand lane',
    rename: 'Rename lane',
    move: 'Move lane',
    active: 'Active',
    processed: 'Steps processed',
    failed: 'Failed',
    instructions: 'Drag, or press Enter, move with the arrow keys and press Enter to drop. Escape cancels.',
  },
  ko: {
    lane: '레인',
    collapse: '레인 접기',
    expand: '레인 펼치기',
    rename: '레인 이름 변경',
    move: '레인 이동',
    active: '실행 중',
    processed: '단계 처리',
    failed: '실패',
    instructions: '드래그하거나 Enter를 누른 뒤 방향키로 이동하세요. Enter로 확정하고 Esc로 취소합니다.',
  },
};

const control =
  'nodrag nopan pointer-events-auto grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-card/80 hover:text-foreground focus-visible:bg-card focus-visible:outline-2 focus-visible:outline-ring';
const directions: Record<string, XYPosition> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

type LaneBandProps = Omit<FlowLanesProps, 'lanes' | 'collapsed'> & { lane: Lane; ordinal: number; collapsed: boolean };

function LaneBand({ lane, ordinal, collapsed, readOnly, progress, onFocus, onMove, onRename, onToggle }: LaneBandProps) {
  const { locale } = useI18n();
  const copy = labels[locale];
  const { screenToFlowPosition } = useReactFlow();
  const [editing, setEditing] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const origin = useRef<(XYPosition & { pointerId: number }) | null>(null);
  const [preview, setPreview] = useState<XYPosition | null>(null);
  const { id, color, dn, role } = lane;
  const label = lane.label || `${copy.lane} ${ordinal}`;
  const roleName = role?.toUpperCase();
  const name = label === roleName ? '' : roleName && label.startsWith(`${roleName} · `) ? label.slice(6) : label;
  const Direction = role === 'uac' ? PhoneOutgoing : PhoneIncoming;
  let active = 0;
  let processed = 0;
  let failed = 0;
  let current: string | undefined;
  if (progress) {
    for (const nodeId of lane.nodeIds) {
      const step = progress[nodeId];
      if (!step) continue;
      processed += step.processed;
      failed += step.failed;
      active += step.active;
      if (step.active) current ??= nodeId;
    }
  }
  const bounds = collapsed ? lane.rootBounds : lane.bounds;
  const toggle = `${collapsed ? copy.expand : copy.collapse}: ${label}`;
  const rename = `${copy.rename}: ${label}`;
  const move = `${copy.move}: ${label}`;
  const Chevron = collapsed ? ChevronRight : ChevronDown;

  function delta(event: PointerEvent<HTMLButtonElement>) {
    if (origin.current?.pointerId !== event.pointerId) return;
    const point = screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
    return { x: point.x - origin.current.x, y: point.y - origin.current.y };
  }

  function endMove(offset?: XYPosition) {
    origin.current = null;
    setPreview(null);
    if (offset && (offset.x || offset.y)) onMove(id, offset);
  }

  return (
    <div
      className="pointer-events-none absolute w-max select-none"
      style={{
        left: bounds.x + (preview?.x ?? 0),
        top: bounds.y + (preview?.y ?? 0),
        minWidth: bounds.width,
        height: bounds.height,
      }}
    >
      <div
        className={`absolute inset-0 -z-10 rounded-[22px] border ${preview ? 'border-dashed' : ''}`}
        aria-hidden="true"
        style={{
          borderColor: `color-mix(in srgb, ${color} ${preview ? 70 : 22}%, transparent)`,
          background: `linear-gradient(110deg, color-mix(in srgb, ${color} ${preview ? 12 : 6}%, transparent), color-mix(in srgb, ${color} 2%, transparent))`,
          boxShadow: 'inset 0 1px color-mix(in srgb, var(--card) 50%, transparent)',
        }}
      />
      <div
        className="flex h-[60px] items-center gap-0.5 pr-5 pl-3 text-[13px] leading-5 text-foreground"
        role="group"
        aria-label={label}
      >
        {!readOnly && (
          <Button
            type="button"
            variant="ghost"
            size="custom"
            className={`${control} cursor-grab touch-none aria-pressed:cursor-grabbing aria-pressed:bg-card`}
            title={`${move} · ${copy.instructions}`}
            aria-label={move}
            aria-description={copy.instructions}
            aria-pressed={preview !== null}
            onPointerDown={(event) => {
              if (event.button !== 0 || origin.current) return;
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
              const point = screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
              origin.current = { ...point, pointerId: event.pointerId };
              setPreview({ x: 0, y: 0 });
            }}
            onPointerMove={(event) => {
              const offset = delta(event);
              if (offset) setPreview(offset);
            }}
            onPointerUp={(event) => {
              const offset = delta(event);
              if (offset) endMove(offset);
            }}
            onPointerCancel={(event) => {
              if (origin.current?.pointerId === event.pointerId) endMove();
            }}
            onLostPointerCapture={(event) => {
              if (origin.current?.pointerId === event.pointerId) endMove();
            }}
            onBlur={() => {
              if (!origin.current) endMove();
            }}
            onClick={(event) => {
              if (event.detail !== 0) return;
              if (preview) endMove(preview);
              else setPreview({ x: 0, y: 0 });
            }}
            onKeyDown={(event) => {
              if (!preview) return;
              if (event.key === 'Escape') {
                event.stopPropagation();
                endMove();
                return;
              }
              const direction = directions[event.key];
              if (!direction || origin.current) return;
              event.preventDefault();
              event.stopPropagation();
              const step = event.shiftKey ? 32 : 8;
              setPreview({ x: preview.x + step * direction.x, y: preview.y + step * direction.y });
            }}
          >
            <GripVertical className="size-4" aria-hidden="true" />
          </Button>
        )}
        {lane.nodeIds.length > 1 && (
          <Button
            type="button"
            variant="ghost"
            size="custom"
            className={`${control} cursor-pointer`}
            title={toggle}
            aria-label={toggle}
            aria-expanded={!collapsed}
            onClick={() => onToggle(id)}
          >
            <Chevron className="size-4" aria-hidden="true" />
          </Button>
        )}
        {role ? (
          <span className={`mx-1 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold ${
            role === 'uac' ? 'bg-[var(--flow-phone)] text-[var(--flow-phone-ink)]' : 'bg-[var(--flow-command)] text-[var(--flow-command-ink)]'
          }`}>
            <Direction className="size-3.5" aria-hidden="true" />
            {poolRoleMessages[locale][role]}
          </span>
        ) : (
          <span
            className="mx-1.5 size-2 rounded-full"
            style={{ backgroundColor: color, boxShadow: `0 0 0 3px color-mix(in srgb, ${color} 12%, transparent)` }}
            aria-hidden="true"
          />
        )}
        {readOnly ? (
          name && <span className="max-w-56 truncate px-1.5 font-semibold" title={label}>{name}</span>
        ) : editing ? (
          <Input
            className="nodrag nopan nowheel pointer-events-auto h-7 w-56 cursor-text rounded-md border border-ring bg-card px-1.5 text-[13px] font-semibold shadow-none select-text focus-visible:ring-2 focus-visible:ring-ring/25 md:text-[13px] dark:bg-card"
            autoFocus
            aria-label={rename}
            defaultValue={label}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={(event) => {
              const value = event.currentTarget.value.trim();
              setEditing(false);
              if (value && value !== label) onRename(id, value);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
              event.preventDefault();
              if (event.key === 'Escape') event.currentTarget.value = label;
              event.currentTarget.blur();
              requestAnimationFrame(() => renameButton.current?.focus({ preventScroll: true }));
            }}
          />
        ) : (
          <Button
            ref={renameButton}
            type="button"
            variant="ghost"
            size="custom"
            className="nodrag nopan group pointer-events-auto flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[13px] font-semibold whitespace-nowrap hover:bg-card/80 focus-visible:outline-2 focus-visible:outline-ring"
            title={rename}
            aria-label={rename}
            onClick={() => setEditing(true)}
          >
            {name && <span className="max-w-56 truncate">{name}</span>}
            <Pencil
              className="size-3 text-muted-foreground opacity-50 group-hover:opacity-100 group-focus-visible:opacity-100"
              aria-hidden="true"
            />
          </Button>
        )}
        {dn && !label.includes(dn) && (
          <span className="ml-1 border-l border-foreground/15 pl-2.5 font-mono text-xs text-muted-foreground">{dn}</span>
        )}
        {current && (
          <Button
            className="nodrag nopan pointer-events-auto ml-2 h-7 gap-1 rounded-md bg-accent px-2 text-xs font-semibold text-[var(--accent-text)] tabular-nums"
            type="button"
            size="custom"
            variant="ghost"
            onClick={() => onFocus?.(current)}
          >
            <LocateFixed aria-hidden="true" className="size-3.5" />
            {copy.active} {active}
          </Button>
        )}
        {(current || processed > 0) && (
          <span className="ml-2 text-xs font-medium text-muted-foreground tabular-nums">
            {copy.processed} {processed}
            {failed > 0 && <span className="ml-2 text-destructive">{copy.failed} {failed}</span>}
          </span>
        )}
        {collapsed && (
          <span className="ml-2 rounded-full bg-card/75 px-2 text-xs font-medium text-muted-foreground tabular-nums">
            +{lane.nodeIds.length - 1}
          </span>
        )}
      </div>
    </div>
  );
}

export function FlowLanes({ lanes, collapsed, ...props }: FlowLanesProps) {
  if (!lanes.length) return null;
  return (
    <ViewportPortal>
      {lanes.map((lane, index) => (
        <LaneBand
          key={`${lane.id}:${props.readOnly}`}
          lane={lane}
          ordinal={index + 1}
          collapsed={collapsed.has(lane.id)}
          {...props}
        />
      ))}
    </ViewportPortal>
  );
}
