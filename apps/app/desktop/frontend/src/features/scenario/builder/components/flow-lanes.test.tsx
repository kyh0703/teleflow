import { ReactFlow } from '@xyflow/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLanes } from '../lib/lane-layout';
import { FlowLanes } from './flow-lanes';

const i18n = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));

function showLane(readOnly = false, collapsed = false) {
  const lanes = buildLanes([
    { id: 'phone', type: 'phone', data: { dn: '103', editorLane: 'Reception' }, position: { x: 50, y: 100 } },
    { id: 'answer', type: 'command', data: {}, position: { x: 390, y: 100 } },
  ], [{ id: 'incoming', source: 'phone', target: 'answer' }]);
  const actions = { onRename: vi.fn(), onToggle: vi.fn(), onMove: vi.fn() };
  render(
    <ReactFlow defaultViewport={{ x: 125, y: -55, zoom: 2 }}>
      <FlowLanes lanes={lanes} collapsed={new Set(collapsed ? ['phone'] : [])} readOnly={readOnly} {...actions} />
    </ReactFlow>
  );
  return actions;
}

describe('FlowLanes', () => {
  beforeEach(() => {
    i18n.locale = 'en';
    vi.stubGlobal('ResizeObserver', class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(960);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(640);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps Korean direction and live step counts visible in a collapsed lane and reveals its active step', () => {
    i18n.locale = 'ko';
    const lanes = buildLanes([
      { id: 'pool', type: 'phonePool', data: { poolRole: 'uas', editorLane: '영업팀' }, position: { x: 0, y: 0 } },
      { id: 'call', type: 'event', data: { event: 'Incoming' }, position: { x: 280, y: 0 } },
      { id: 'answer', type: 'command', data: { command: 'Answer' }, position: { x: 560, y: 0 } },
    ], [{ id: 'first', source: 'pool', target: 'call' }, { id: 'next', source: 'call', target: 'answer' }]);
    const onFocus = vi.fn();
    render(<ReactFlow>
      <FlowLanes lanes={lanes} collapsed={new Set(['pool'])} readOnly onMove={vi.fn()} onToggle={vi.fn()} onRename={vi.fn()}
        progress={{ call: { active: 0, processed: 3, failed: 0 }, answer: { active: 1, processed: 2, failed: 1 } }}
        onFocus={onFocus} />
    </ReactFlow>);
    expect(screen.getByText(/UAS.*착신/)).toBeVisible();
    expect(screen.getByText('영업팀')).toBeVisible();
    expect(screen.getByText(/처리 5/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /실행 중/ }));
    expect(onFocus).toHaveBeenCalledExactlyOnceWith('answer');
  });

  it('commits a single flow-space delta at drop, not during a drag or after cancellation', () => {
    const { onMove } = showLane();
    const handle = screen.getByRole('button', { name: /Move lane.*Reception/ });
    handle.setPointerCapture = vi.fn();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 330, clientY: 140 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 390, clientY: 110 });
    fireEvent.pointerCancel(handle, { pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 390, clientY: 110 });
    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 330, clientY: 140 });
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: 390, clientY: 110 });
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { pointerId: 2, clientX: 410, clientY: 100 });
    expect(onMove).toHaveBeenCalledExactlyOnceWith('phone', { x: 40, y: -20 });
  });

  it('cancels a draft on Escape and waits for Korean composition to finish before renaming', () => {
    const { onRename } = showLane();
    const edit = () => fireEvent.click(screen.getByRole('button', { name: /Rename lane.*Reception/ }));
    edit();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'discard' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    edit();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '  안내 데스크  ' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onRename).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRename).toHaveBeenCalledExactlyOnceWith('phone', '안내 데스크');
  });

  it('allows a collapsed lane to be inspected without editing it in read-only mode', () => {
    i18n.locale = 'ko';
    const { onToggle } = showLane(true, true);
    const toggle = screen.getByRole('button', { name: /펼치기/, expanded: false });
    expect(screen.getAllByRole('button')).toEqual([toggle]);
    expect(screen.getByText('Reception')).toBeVisible();
    expect(screen.getByText(/103/)).toBeVisible();
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledExactlyOnceWith('phone');
  });
});
