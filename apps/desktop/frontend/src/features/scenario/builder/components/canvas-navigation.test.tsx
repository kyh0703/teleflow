import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider, type Node } from '@xyflow/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '@/lib/i18n/messages';
import { CanvasNavigation, readViewport, saveViewport } from './canvas-navigation';

const language = vi.hoisted(() => ({ locale: 'en' as 'en' | 'ko' }));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ locale: language.locale, messages: getTranslations(language.locale) }),
}));

afterEach(() => {
  language.locale = 'en';
  vi.unstubAllGlobals();
});

const nodes: Node[] = [
  { id: 'a', type: 'phone', position: { x: 0, y: 0 }, data: { dn: '201', authPassword: 'not-searchable' } },
  { id: 'b', type: 'phone', position: { x: 0, y: 200 }, data: { dn: '202' } },
  { id: 'first', type: 'event', position: { x: 240, y: 0 }, data: { event: 'Connected' } },
  { id: 'second', type: 'event', position: { x: 240, y: 200 }, data: { event: 'Connected' } },
];

function editor(props: Partial<ComponentProps<typeof CanvasNavigation>> = {}) {
  return (
    <ReactFlowProvider initialWidth={900} initialHeight={600}>
      <div id="xyflow" tabIndex={0}>
        <input aria-label="Number" />
        <CanvasNavigation
          scenarioId="one" nodes={nodes} errors={[]} readOnly={false}
          edges={[{ id: 'ac', source: 'a', target: 'first' }, { id: 'bc', source: 'b', target: 'second' }]}
          onFocus={vi.fn()} onArrange={vi.fn()} onPreview={vi.fn()} {...props}
        />
      </div>
    </ReactFlowProvider>
  );
}

describe('Canvas navigation', () => {
  it('distinguishes repeated steps by the connected phone without indexing credentials', () => {
    const onFocus = vi.fn();
    render(editor({ onFocus, readOnly: true }));
    fireEvent.keyDown(document.getElementById('xyflow')!, { key: 'f', ctrlKey: true });
    const search = screen.getByRole('searchbox');
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: 'not-searchable' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onFocus).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: 'connected 202' } });
    fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
    expect(onFocus).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onFocus).toHaveBeenCalledExactlyOnceWith('second');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('leaves Find to fields, dialogs and other workspaces, then returns focus on Escape', () => {
    language.locale = 'ko';
    const { rerender } = render(editor());
    const root = document.getElementById('xyflow')!;
    const find = { key: 'f', metaKey: true };
    expect(fireEvent.keyDown(screen.getByLabelText('Number'), find)).toBe(true);
    root.hidden = true;
    expect(fireEvent.keyDown(window, find)).toBe(true);
    root.hidden = false;
    rerender(<>{editor()}<div role="dialog"><button>Cancel</button></div></>);
    expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), find)).toBe(true);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    rerender(editor());
    const trigger = screen.getByRole('button', { name: '노드 검색' });
    fireEvent.keyDown(trigger, find);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(trigger).toHaveFocus();
  });

  it('only offers a focus action for validation issues with a live node', () => {
    const onFocus = vi.fn();
    render(editor({ onFocus, errors: [
      { type: 'required-field', message: 'Missing endpoint' },
      { type: 'isolated', nodeId: 'removed', message: 'Disconnected branch' },
      { type: 'required-field', nodeId: 'b', message: 'Provide PBX' },
    ] }));
    fireEvent.click(screen.getByRole('button', { name: /Validation issues/ }));
    expect(screen.getByText('Missing endpoint')).toBeVisible();
    expect(screen.getByText('Disconnected branch')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Missing endpoint|Disconnected branch/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Provide PBX/ }));
    expect(onFocus).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('never turns an empty selection into a full layout and prevents edits in read-only mode', () => {
    const onArrange = vi.fn();
    const { rerender } = render(editor({ onArrange }));
    fireEvent.click(screen.getByRole('button', { name: 'Arrange nodes' }));
    expect(screen.getByRole('button', { name: 'Arrange selection' })).toBeDisabled();
    const selected = nodes.map((node) => ({ ...node, selected: node.type === 'event' }));
    rerender(editor({ nodes: selected, onArrange }));
    fireEvent.click(screen.getByRole('button', { name: 'Arrange selection' }));
    expect(onArrange).toHaveBeenCalledExactlyOnceWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Arrange nodes' }));
    rerender(editor({ nodes: selected, onArrange, readOnly: true }));
    expect(screen.queryByRole('button', { name: 'Arrange all nodes' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Arrange nodes' })).toBeDisabled();
  });

  it('keeps a manually collapsed overview closed as the graph grows, but not across scenarios', () => {
    const many = Array.from({ length: 16 }, (_, index) => ({ ...nodes[0], id: String(index) }));
    const { rerender } = render(editor({ nodes: many }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide minimap' }));
    rerender(editor({ nodes: [...many, ...nodes] }));
    expect(screen.getByRole('button', { name: 'Show minimap' })).toBeVisible();
    rerender(editor({ scenarioId: 'two', nodes: many }));
    expect(screen.getByRole('button', { name: 'Hide minimap' })).toBeVisible();
  });
});

describe('Scenario viewport', () => {
  it('keeps the last usable position per scenario and discards corrupted storage', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    const position = { x: -17.5, y: 0, zoom: 0.75 };
    saveViewport('a', position);
    saveViewport('a', { ...position, y: Infinity });
    expect(readViewport('a')).toEqual(position);
    expect(readViewport('b')).toBeUndefined();
    const [key] = values.keys();
    for (const raw of ['{', 'null', '{"x":"0","y":1,"zoom":1}', '{"x":0,"y":1,"zoom":0}', '{"x":0,"y":1,"zoom":999}']) {
      values.set(key, raw);
      expect(readViewport('a')).toBeUndefined();
    }
  });
});
