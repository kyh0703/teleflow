import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeShell } from './node-shell';

const state = {
  connection: { inProgress: false, fromNode: null as { id: string } | null },
  mode: { readOnly: false, zoom: 1 },
  locale: 'en' as 'en' | 'ko',
  errors: [] as { nodeId: string; message: string }[],
};

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ locale: state.locale }) }));
vi.mock('../../store/canvas-mode', () => ({ useCanvasMode: () => state.mode }));
vi.mock('../../store/flow-editor-context', () => ({ useFlowEditorValidationErrors: () => state.errors }));
vi.mock('@xyflow/react', () => ({
  Position: { Left: 'left', Right: 'right' },
  useConnection: (select: (connection: typeof state.connection) => string | null) => select(state.connection),
}));
vi.mock('../limit-handle', () => ({
  LimitHandle: ({ id, type, position, isConnectable }: {
    id: string; type: string; position: string; isConnectable: boolean;
  }) => <div data-testid={`${type}-${id}`} data-position={position} data-connectable={String(isConnectable)} />,
}));

const step = { nodeId: 'dial', title: 'MakeCall', summary: '4300', detail: 'call-A', icon: <span />, tone: 'command' as const, data: {} };

describe('NodeShell', () => {
  beforeEach(() => {
    state.connection = { inProgress: false, fromNode: null };
    state.mode = { readOnly: false, zoom: 1 };
    state.locale = 'en';
    state.errors = [];
  });

  it('keeps side anchors for edges while disabling both handles during read-only playback', () => {
    const { rerender } = render(<NodeShell {...step} />);
    const target = screen.getByTestId('target-target');
    const source = screen.getByTestId('source-source');
    expect(target).toHaveAttribute('data-position', 'left');
    expect(source).toHaveAttribute('data-position', 'right');
    expect(target).toHaveAttribute('data-connectable', 'true');
    expect(source).toHaveAttribute('data-connectable', 'true');
    state.mode.readOnly = true;
    rerender(<NodeShell {...step} status="running" />);
    expect(target).toHaveAttribute('data-connectable', 'false');
    expect(source).toHaveAttribute('data-connectable', 'false');
    expect(screen.getByText('Active')).toBeVisible();
    expect(screen.getByText('4300')).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the actionable issue on this card instead of a previous result and clears it after correction', () => {
    state.errors = [
      { nodeId: 'other', message: 'Check the PBX.' },
      { nodeId: 'dial', message: 'Enter a number.' },
      { nodeId: 'dial', message: 'Check the timeout.' },
    ];
    const { rerender } = render(<NodeShell {...step} status="completed" />);
    expect(screen.getByRole('status')).toHaveTextContent('Enter a number.');
    expect(screen.getByRole('status')).toHaveAttribute('title', 'Enter a number.\nCheck the timeout.');
    expect(screen.queryByText('Done')).toBeNull();
    state.errors = [];
    rerender(<NodeShell {...step} status="completed" />);
    expect(screen.queryByText('Enter a number.')).toBeNull();
    expect(screen.getByText('Done')).toBeVisible();
  });

  it('offers separate success and failure outputs only for executable steps', () => {
    const { rerender } = render(<NodeShell {...step} />);
    expect(screen.getByTestId('source-failure')).toHaveAttribute('data-connectable', 'true');
    rerender(<NodeShell {...step} data={{ disabled: true }} />);
    expect(screen.getByTestId('source-failure')).toHaveAttribute('data-connectable', 'false');
    rerender(<NodeShell {...step} showTargetHandle={false} />);
    expect(screen.queryByTestId('source-failure')).toBeNull();
  });

  it('omits the target handle for start nodes', () => {
    render(<NodeShell {...step} showTargetHandle={false} />);
    expect(screen.queryByTestId('target-target')).toBeNull();
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'true');
  });

  it('prevents a second start or self-connection during a connection gesture', () => {
    state.connection = { inProgress: true, fromNode: { id: 'other' } };
    const { rerender } = render(<NodeShell {...step} />);
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-connectable', 'true');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'false');
    state.connection.fromNode = { id: 'dial' };
    rerender(<NodeShell {...step} />);
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-connectable', 'false');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'true');
  });

  it('preserves the key summary and execution outcome when zoomed out', () => {
    const { rerender } = render(<NodeShell {...step} />);
    expect(screen.getByText('call-A')).toBeVisible();
    state.mode.zoom = 0.45;
    rerender(<NodeShell {...step} />);
    expect(screen.getByText('4300')).toBeVisible();
    expect(screen.queryByText('call-A')).toBeNull();
    rerender(<NodeShell {...step} status="completed" />);
    expect(screen.getByText('Done')).toBeVisible();
    rerender(<NodeShell {...step} status="failed" />);
    expect(screen.queryByText('Done')).toBeNull();
    expect(screen.getByText('Failed')).toBeVisible();
  });

  it('exposes pin, note and disabled state without intercepting the canvas context menu', () => {
    state.locale = 'ko';
    const contextMenu = vi.fn();
    render(<div onContextMenu={contextMenu}>
      <NodeShell {...step} data={{ editorPinned: true, editorNote: '상대 내선 확인', disabled: true }} />
    </div>);
    expect(screen.getByLabelText('위치 고정')).toBeVisible();
    expect(screen.getByLabelText(/상대 내선 확인/)).toBeVisible();
    expect(screen.getByLabelText('비활성화')).toBeVisible();
    fireEvent.contextMenu(screen.getByText('MakeCall'));
    expect(contextMenu).toHaveBeenCalledOnce();
  });
});
