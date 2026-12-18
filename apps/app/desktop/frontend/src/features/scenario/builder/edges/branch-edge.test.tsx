import { fireEvent, render, screen } from '@testing-library/react';
import { Position, type EdgeProps } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EdgeAnimationMessage } from '@/features/execution/types/execution';
import { buildBranchEdge, getBranchPath } from '../lib/flow-connection';
import { CanvasModeProvider } from '../store/canvas-mode';
import { BranchEdge } from './branch-edge';

const removeEdge = vi.fn();
const onInsert = vi.fn();
const onSelect = vi.fn();
const locale = { locale: 'en' };
const animations: EdgeAnimationMessage[] = [];

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => locale }));
vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionEdgeAnimations: () => animations,
}));
vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorActions: () => ({ removeEdge }),
}));

const props: EdgeProps = {
  id: 'edge-1',
  source: 'source-1',
  target: 'target-1',
  sourceX: 16,
  sourceY: 24,
  sourcePosition: Position.Right,
  targetX: 128,
  targetY: 96,
  targetPosition: Position.Left,
  type: 'branch',
  markerEnd: 'url(#arrow)',
};

function edge(overrides: Partial<EdgeProps> = {}, readOnly = false) {
  return (
    <CanvasModeProvider value={{ readOnly, zoom: 1, onInsert, onNodeAction: vi.fn() }}>
      <svg>
        <g className="react-flow__edge" tabIndex={0} onClick={onSelect} onKeyDown={onSelect}>
          <BranchEdge {...props} {...overrides} />
        </g>
      </svg>
    </CanvasModeProvider>
  );
}

describe('branch routes', () => {
  it('persists an explicit failure output as the recovery path understood by the runner', () => {
    const failure = buildBranchEdge({ source: 'wait', sourceHandle: 'failure', target: 'hangup' });
    expect(failure).toMatchObject({ sourceHandle: 'failure', data: { branchType: 'failure' } });
  });

  it('rounds a short forward step without turning back through either handle', () => {
    const [path, x, y] = getBranchPath({ ...props, targetX: 28 }, false);
    const points = [...path.matchAll(/(-?\d+(?:\.\d+)?)[, ](-?\d+(?:\.\d+)?)/g)];

    expect(path).toContain('Q');
    expect(Math.min(...points.map(point => Number(point[1])))).toBe(16);
    expect(Math.max(...points.map(point => Number(point[1])))).toBe(28);
    expect([x, y]).toEqual([22, 60]);
  });

  it('takes same-row return routes around opposite sides of the cards', () => {
    const returning = { ...props, sourceX: 320, targetX: 32, sourceY: 72, targetY: 72 };
    const [, x, successY] = getBranchPath(returning, false);
    const [, failureX, failureY] = getBranchPath(returning, true);

    expect(x).toBe(176);
    expect(failureX).toBe(176);
    expect(successY).toBeLessThan(22);
    expect(failureY).toBeGreaterThan(122);
  });
});

describe('BranchEdge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    locale.locale = 'en';
    animations.length = 0;
  });

  it('distinguishes both outcomes without selection and keeps the failure condition', () => {
    const { rerender } = render(edge({ data: { branchType: 'success' } }));
    expect(screen.getByText('Success')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Insert component' })).toBeVisible();
    const successColor = document.getElementById('edge-1')!.style.stroke;
    rerender(edge({ sourceHandleId: 'failure', data: { condition: '486' } }));
    expect(screen.getByText(/Failure.*486/)).toBeVisible();
    expect(document.getElementById('edge-1')!.style.stroke).not.toBe(successColor);
    expect(screen.queryByText('Success')).toBeNull();
  });

  it('keeps direction and selection available through a non-interactive condition label', () => {
    render(edge({ data: { condition: 'ok' } }));
    const path = document.getElementById('edge-1')!;
    expect(path).toHaveAttribute('marker-end', 'url(#arrow)');
    expect(screen.getByText('ok').closest('[pointer-events="none"]')).not.toBeNull();

    fireEvent.click(path);
    fireEvent.keyDown(path, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('emphasizes the selected path without losing the failure cue or localized label', () => {
    locale.locale = 'ko';
    const failure = { data: { branchType: 'failure' } };
    const { rerender } = render(edge(failure));
    const path = document.getElementById('edge-1')!;
    const width = parseFloat(path.style.strokeWidth);
    const color = path.style.stroke;
    rerender(edge({ ...failure, selected: true }));

    expect(parseFloat(path.style.strokeWidth)).toBeGreaterThan(width);
    expect(path.style.stroke).toBe(color);
    expect(path.style.strokeDasharray).not.toBe('');
    expect(screen.getByText('실패')).toBeVisible();
    expect(screen.getByRole('button', { name: '구성 요소 삽입' })).toBeVisible();
  });

  it('shows progress along the selected route without intercepting pointer actions', () => {
    animations.push({ id: 'run', edgeId: 'edge-1', method: 'progress', timestamp: 1, duration: 1200 });
    render(edge({ selected: true }));
    const stream = screen.getByTestId('branch-edge-active-stream');
    expect(stream.getAttribute('d')).toBe(document.getElementById('edge-1')!.getAttribute('d'));
    expect(stream).toHaveAttribute('stroke-dasharray');
    expect(stream).toHaveAttribute('pointer-events', 'none');
  });

  it('opens insertion at the pointer in screen coordinates without selecting the edge', () => {
    render(edge({ selected: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Insert component' }), { clientX: 618, clientY: 339 });

    expect(onInsert).toHaveBeenCalledWith('edge-1', { x: 618, y: 339 });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('anchors keyboard insertion to the rendered midpoint instead of the viewport origin', () => {
    render(edge({ selected: true }));
    const insert = screen.getByRole('button', { name: 'Insert component' });
    vi.spyOn(insert, 'getBoundingClientRect').mockReturnValue(new DOMRect(616, 320, 24, 24));
    fireEvent.keyDown(insert, { key: 'Enter' });
    fireEvent.click(insert);

    expect(onInsert).toHaveBeenCalledExactlyOnceWith('edge-1', { x: 628, y: 332 });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('deletes the current edge from its context menu', async () => {
    render(edge());
    fireEvent.contextMenu(document.getElementById('edge-1')!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(removeEdge).toHaveBeenCalledWith('edge-1');
  });

  it('does not expose insertion or deletion in a read-only canvas', () => {
    render(edge({ selected: true, sourceHandleId: 'failure' }, true));
    const path = document.getElementById('edge-1')!;
    fireEvent.mouseOver(path);
    fireEvent.contextMenu(path);

    expect(screen.getByText('Failure')).toBeVisible();
    expect(screen.queryByRole('button', { hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(removeEdge).not.toHaveBeenCalled();
  });
});
