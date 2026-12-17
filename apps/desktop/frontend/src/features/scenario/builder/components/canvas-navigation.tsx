import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useReactFlow, useStore, type Edge, type Node, type Viewport } from '@xyflow/react';
import {
  ArrowUpRight,
  Box,
  Eye,
  Minus,
  Plus,
  Scan,
  Search,
  SquareDashedMousePointer,
  TriangleAlert,
  Workflow,
  X,
} from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { workspaceStorageKey } from '@/features/workspaces/storage';
import { useI18n } from '@/lib/i18n/provider';
import { componentCatalog } from '../lib/component-catalog';
import { resolveInstanceAssignments } from '../lib/instance-assignment';
import { getInstanceDisplayName } from '../lib/instance-key';
import { sourceName } from '../lib/next-node';
import { NODE_CATEGORY_THEMES } from '../lib/node-category-theme';
import type { ValidationError } from '../lib/validation';
import { useCanvasMode } from '../store/canvas-mode';
import { isStartSourceNodeType, normalizeStartSourceNodeType } from '../types/scenario';
import { CanvasMinimap } from './canvas-minimap';

const storedViewport = z.object({ x: z.number(), y: z.number(), zoom: z.number().min(0.1).max(2) });

export function readViewport(id: string): Viewport | undefined {
  if (!id.trim()) return;
  const key = workspaceStorageKey(`teleflow-flow-viewport:${id}`);
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return storedViewport.safeParse(JSON.parse(raw)).data;
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof DOMException)) throw error;
  }
}

export function saveViewport(id: string, viewport: Viewport): void {
  if (!id.trim()) return;
  const parsed = storedViewport.safeParse(viewport);
  if (!parsed.success) return;
  const key = workspaceStorageKey(`teleflow-flow-viewport:${id}`);
  try {
    localStorage.setItem(key, JSON.stringify(parsed.data));
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  }
}

interface CanvasNavigationProps {
  nodes: Node[];
  edges: Edge[];
  onFocus: (nodeId: string) => void;
  onArrange: (selectedOnly: boolean) => void;
  onPreview: () => void;
  readOnly: boolean;
  scenarioId: string;
  errors: ValidationError[];
}

const labels = {
  en: {
    navigation: 'Canvas navigation',
    zoomOut: 'Zoom out',
    zoomIn: 'Zoom in',
    reset: 'Reset zoom to 100%',
    fit: 'Fit to view',
    search: 'Search nodes',
    hint: 'Name, number, note or ID',
    empty: 'No matching nodes',
    issues: 'Validation issues',
    arrange: 'Arrange nodes',
    all: 'Arrange all nodes',
    selection: 'Arrange selection',
    preview: 'Preview',
    close: 'Close',
  },
  ko: {
    navigation: '캔버스 탐색',
    zoomOut: '축소',
    zoomIn: '확대',
    reset: '100%로 되돌리기',
    fit: '화면에 맞추기',
    search: '노드 검색',
    hint: '이름, 번호, 메모 또는 ID',
    empty: '검색 결과가 없습니다',
    issues: '검증 오류',
    arrange: '노드 정렬',
    all: '전체 노드 정렬',
    selection: '선택한 노드 정렬',
    preview: '미리보기',
    close: '닫기',
  },
};

const tool = 'size-[30px] rounded-[9px] aria-expanded:bg-accent aria-expanded:text-[var(--accent-text)]';
const row =
  'group flex w-full cursor-pointer items-center justify-start gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] font-normal whitespace-normal hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50';
const list = 'min-h-0 overflow-y-auto overscroll-contain p-1.5';

type Panel = 'search' | 'issues' | 'arrange';

function ZoomControls() {
  const { locale } = useI18n();
  const copy = labels[locale];
  const { zoom } = useCanvasMode();
  const { zoomOut, zoomIn, zoomTo, fitView } = useReactFlow();
  const min = useStore((state) => state.minZoom);
  const max = useStore((state) => state.maxZoom);
  const percent = `${Math.round(zoom * 100)}%`;

  return (
    <div className="flex items-center gap-0.5">
      <Button
        className={tool}
        type="button"
        variant="ghost"
        size="icon-sm"
        title={copy.zoomOut}
        aria-label={copy.zoomOut}
        disabled={zoom <= min}
        onClick={() => void zoomOut()}
      >
        <Minus aria-hidden="true" />
      </Button>
      <Button
        className="h-[30px] w-12 rounded-[9px] px-0 text-xs font-semibold text-foreground tabular-nums"
        type="button"
        variant="ghost"
        title={copy.reset}
        aria-label={`${percent} · ${copy.reset}`}
        onClick={() => void zoomTo(1)}
      >
        {percent}
      </Button>
      <Button
        className={tool}
        type="button"
        variant="ghost"
        size="icon-sm"
        title={copy.zoomIn}
        aria-label={copy.zoomIn}
        disabled={zoom >= max}
        onClick={() => void zoomIn()}
      >
        <Plus aria-hidden="true" />
      </Button>
      <Button
        className={tool}
        type="button"
        variant="ghost"
        size="icon-sm"
        title={copy.fit}
        aria-label={copy.fit}
        onClick={() => void fitView({ padding: { x: '6%', top: '70px', bottom: '88px' }, maxZoom: 1.15 })}
      >
        <Scan aria-hidden="true" />
      </Button>
    </div>
  );
}

function NodeSearch({ nodes, edges, onFocus }: Pick<CanvasNavigationProps, 'nodes' | 'edges' | 'onFocus'>) {
  const { locale } = useI18n();
  const copy = labels[locale];
  const [query, setQuery] = useState('');
  const entries = useMemo(() => {
    const { assignedInstanceIds } = resolveInstanceAssignments(nodes, edges);
    const sources = new Map<string, string>();
    for (const node of nodes) {
      if (isStartSourceNodeType(node.type)) sources.set(node.id, getInstanceDisplayName(node));
    }
    return nodes
      .filter((node) => !node.hidden)
      .map((node) => {
        const { id, type, data } = node;
        const section = componentCatalog[type === 'command' ? 1 : type === 'event' ? 2 : 0];
        const key = sources.has(id) ? normalizeStartSourceNodeType(type) : `${type}-${sourceName(node)}`;
        const item = section.items.find((candidate) => candidate.type === key);
        const title = (typeof data.label === 'string' && data.label.trim()) || item?.label || type || id;
        const instance = sources.get(assignedInstanceIds.get(id) ?? id);
        const detail = [
          instance,
          data.number,
          data.calledNumber,
          data.wsPeerDn,
          data.editorLane,
          data.callId,
          data.editorNote,
        ]
          .filter((value) => typeof value === 'string' && value && value !== title)
          .join(' · ');
        const text = [id, key, item?.label, title, detail].join(' ').toLowerCase();
        return { id, title, detail, text, tone: section.tone, icon: item?.icon ?? Box };
      });
  }, [nodes, edges]);
  const search = query.trim().toLowerCase();
  const words = search.split(/\s+/);
  const matches = search ? entries.filter(({ text }) => words.every((word) => text.includes(word))) : entries;

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b py-2 pr-11 pl-3.5 text-muted-foreground focus-within:border-ring focus-within:text-[var(--accent-text)]">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <Input
          className="h-7 flex-1 border-0 p-0 text-[13px] text-foreground shadow-none focus-visible:ring-0 md:text-[13px] dark:bg-transparent"
          type="search"
          aria-label={copy.search}
          placeholder={copy.hint}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches.length) {
              event.preventDefault();
              onFocus(matches[0].id);
            }
          }}
        />
        <span className="text-xs tabular-nums" aria-live="polite">
          {matches.length}
        </span>
      </div>
      <div className={list}>
        {!matches.length && (
          <p className="py-5 text-center text-xs text-muted-foreground" role="status">
            {copy.empty}
          </p>
        )}
        {matches.map(({ id, title, detail, icon: Icon, tone }) => (
          <Button key={id} className={row} type="button" variant="ghost" size="custom" onClick={() => onFocus(id)}>
            <span
              className={`grid size-7 shrink-0 place-items-center rounded-lg ${NODE_CATEGORY_THEMES[tone].paletteItemClass}`}
            >
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{title}</span>
              <span className="block truncate text-xs text-muted-foreground">{detail || id}</span>
            </span>
            <ArrowUpRight
              className="size-3.5 shrink-0 text-[var(--accent-text)] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
              aria-hidden="true"
            />
          </Button>
        ))}
      </div>
    </>
  );
}

function Issues({ nodes, errors, onFocus }: Pick<CanvasNavigationProps, 'nodes' | 'errors' | 'onFocus'>) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return (
    <div className={list}>
      {errors.map(({ nodeId, message }, index) => {
        const node = nodeId && byId.get(nodeId);
        if (!node || node.hidden)
          return (
            <p key={index} className="p-2 text-xs wrap-anywhere text-muted-foreground">
              {message}
            </p>
          );
        const title = (typeof node.data.label === 'string' && node.data.label.trim()) || sourceName(node);
        return (
          <Button key={index} className={row} type="button" variant="ghost" size="custom" onClick={() => onFocus(node.id)}>
            <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{title}</span>
              <span className="block text-xs leading-relaxed wrap-anywhere text-muted-foreground">{message}</span>
            </span>
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        );
      })}
    </div>
  );
}

function NavigationTools({
  nodes,
  edges,
  onFocus,
  onArrange,
  onPreview,
  readOnly,
  errors,
}: Omit<CanvasNavigationProps, 'scenarioId'>) {
  const { locale } = useI18n();
  const copy = labels[locale];
  const [panel, setPanel] = useState<Panel | null>(null);
  const nav = useRef<HTMLElement>(null);
  const panelId = useId();
  const issueLabel = `${copy.issues} (${errors.length})`;

  useEffect(() => {
    const find = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        (event.key.toLowerCase() !== 'f' && event.code !== 'KeyF')
      )
        return;
      const editor = nav.current?.closest('#xyflow');
      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (
        !editor ||
        editor.closest('[hidden], [inert], [aria-hidden="true"]') ||
        (target && target !== document.body && !editor.contains(target)) ||
        target?.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="checkbox"]',
        ) ||
        document.querySelector('dialog[open], [role="dialog"]:not([hidden]), [role="alertdialog"]:not([hidden])')
      )
        return;
      event.preventDefault();
      setPanel('search');
    };
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, []);

  useEffect(() => {
    if (panel)
      nav.current?.querySelector<HTMLElement>('[role="dialog"] :is(input, button):enabled')?.focus({ preventScroll: true });
  }, [panel]);

  useEffect(() => {
    if (!panel) return;
    if ((panel === 'arrange' && readOnly) || (panel === 'issues' && !errors.length)) {
      setPanel(null);
      return;
    }
    const dismiss = (event: PointerEvent | FocusEvent) => {
      if (!(event.target instanceof Element) || nav.current?.contains(event.target)) return;
      if (event.type === 'focusin' && event.target.id === 'xyflow') return;
      setPanel(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
    };
  }, [panel, readOnly, errors.length]);

  function trigger(name: Panel) {
    return {
      'aria-haspopup': 'dialog' as const,
      'aria-expanded': panel === name,
      'aria-controls': panel === name ? panelId : undefined,
      onClick: () => setPanel(panel === name ? null : name),
    };
  }

  function close() {
    nav.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus({ preventScroll: true });
    setPanel(null);
  }

  function focusNode(id: string) {
    close();
    onFocus(id);
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const items = event.currentTarget.querySelectorAll<HTMLElement>('input, button:enabled');
      const index = Array.prototype.indexOf.call(items, event.target);
      event.preventDefault();
      items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  }

  return (
    <nav
      ref={nav}
      aria-label={copy.navigation}
      className="nodrag nopan nowheel pointer-events-none absolute inset-x-3.5 top-3.5 bottom-20 z-[7] flex flex-col items-start gap-2"
    >
      <div className="scenario-glass pointer-events-auto flex max-w-full shrink-0 flex-wrap items-center gap-0.5 rounded-[14px] p-1 text-muted-foreground">
        <ZoomControls />
        <span className="mx-1 hidden h-4 w-px bg-border @min-[22rem]:block" aria-hidden="true" />
        <div className="flex items-center gap-0.5">
          <Button
            className={tool}
            type="button"
            variant="ghost"
            size="icon-sm"
            title={`${copy.search} (Ctrl+F / ⌘F)`}
            aria-label={copy.search}
            aria-keyshortcuts="Control+f Meta+f"
            {...trigger('search')}
          >
            <Search aria-hidden="true" />
          </Button>
          <Button
            className={tool}
            type="button"
            variant="ghost"
            size="icon-sm"
            title={copy.arrange}
            aria-label={copy.arrange}
            disabled={readOnly}
            {...trigger('arrange')}
          >
            <Workflow aria-hidden="true" />
          </Button>
          <Button
            className={`${tool} gap-1.5 text-xs @min-[40rem]:w-auto @min-[40rem]:px-2.5`}
            type="button"
            variant="ghost"
            size="icon-sm"
            title={copy.preview}
            aria-label={copy.preview}
            onClick={() => {
              setPanel(null);
              onPreview();
            }}
          >
            <Eye aria-hidden="true" />
            <span className="hidden @min-[40rem]:inline">{copy.preview}</span>
          </Button>
          {errors.length > 0 && (
            <Button
              className={`${tool} w-auto gap-1 bg-[var(--flow-failure-bg)] px-2 text-xs text-destructive tabular-nums hover:text-destructive`}
              type="button"
              variant="ghost"
              size="icon-sm"
              title={issueLabel}
              aria-label={issueLabel}
              {...trigger('issues')}
            >
              <TriangleAlert className="size-3.5" aria-hidden="true" />
              {errors.length > 99 ? '99+' : errors.length}
            </Button>
          )}
        </div>
      </div>
      {panel && (
        <div
          key={panel}
          className="flow-dock pointer-events-auto relative flex max-h-[22rem] min-h-0 w-80 max-w-full flex-col text-card-foreground"
          id={panelId}
          role="dialog"
          aria-label={copy[panel]}
          onKeyDown={navigate}
        >
          {panel === 'search' ? (
            <NodeSearch nodes={nodes} edges={edges} onFocus={focusNode} />
          ) : (
            <>
              <h2 className="shrink-0 border-b py-3 pr-11 pl-3.5 text-[13px] font-semibold">
                {panel === 'issues' ? issueLabel : copy.arrange}
              </h2>
              {panel === 'issues' ? (
                <Issues nodes={nodes} errors={errors} onFocus={focusNode} />
              ) : (
                <div className={list}>
                  <Button
                    className={row}
                    type="button"
                    variant="ghost"
                    size="custom"
                    disabled={readOnly}
                    onClick={() => {
                      close();
                      onArrange(false);
                    }}
                  >
                    <Workflow className="size-4" aria-hidden="true" />
                    {copy.all}
                  </Button>
                  <Button
                    className={row}
                    type="button"
                    variant="ghost"
                    size="custom"
                    disabled={readOnly || !nodes.some((node) => node.selected && !node.hidden && !node.data.editorPinned)}
                    onClick={() => {
                      close();
                      onArrange(true);
                    }}
                  >
                    <SquareDashedMousePointer className="size-4" aria-hidden="true" />
                    {copy.selection}
                  </Button>
                </div>
              )}
            </>
          )}
          <Button
            className="absolute top-2 right-2 size-7 rounded-lg text-muted-foreground"
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={copy.close}
            title={copy.close}
            onClick={close}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      )}
    </nav>
  );
}

export function CanvasNavigation({ scenarioId, ...props }: CanvasNavigationProps) {
  return (
    <>
      <NavigationTools key={scenarioId} {...props} />
      <CanvasMinimap
        key={`map:${scenarioId}`}
        nodeCount={props.nodes.length}
        edgeCount={props.edges.length}
        onFocus={props.onFocus}
      />
    </>
  );
}
