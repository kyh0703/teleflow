import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { NodeShell } from './node-shell';

const deleteSelected = vi.fn();
const deleteNode = vi.fn();

const storeState = {
  connection: {
    inProgress: false,
    fromNode: null as { id: string } | null,
  }
};

vi.mock('@xyflow/react', () => ({
  Position: {
    Left: 'left',
    Right: 'right',
    Top: 'top',
    Bottom: 'bottom',
  },
  useConnection: () => storeState.connection,
}));

vi.mock('../../hooks/use-delete', () => ({
  useDelete: () => ({
    canDelete: true,
    deleteSelected,
    deleteNode,
  }),
}));

vi.mock('../builder-delete-context-menu', () => ({
  BuilderDeleteContextMenu: ({
    children,
    onDelete,
  }: {
    children: React.ReactNode;
    onDelete: () => void;
  }) => (
    <div data-testid="builder-delete-context-menu" onContextMenu={() => onDelete()}>
      {children}
    </div>
  ),
}));

vi.mock('../limit-handle', () => ({
  LimitHandle: ({
    className,
    id,
    isConnectable,
    type,
    position,
  }: {
    className?: string;
    id: string;
    isConnectable?: boolean;
    type: string;
    position: string;
  }) => (
    <div
      data-testid={`${type}-${id}`}
      data-position={position}
      data-class={className}
      data-connectable={String(isConnectable)}
    />
  ),
}));

describe('NodeShell side handles', () => {
  it('renders target and source handles by default', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByTestId('target-target')).toHaveAttribute('data-position', 'left');
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-connectable', 'true');
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-class', expect.stringContaining('!rounded-full'));
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-class', expect.stringContaining('!border-0'));
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-position', 'right');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'true');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-class', expect.stringContaining('!rounded-full'));
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-class', expect.stringContaining('!border-0'));
    expect(screen.queryByText('Action / Command')).not.toBeInTheDocument();
    expect(screen.queryByTestId('node-shell-delete')).not.toBeInTheDocument();
  });

  it('renders only the source handle when target is disabled', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Instance"
        icon={<span>icon</span>}
        showTargetHandle={false}
      />
    );

    expect(screen.queryByTestId('target-target')).not.toBeInTheDocument();
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-position', 'right');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'true');
  });

  it('disables non-source start handles while another node is connecting', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = true;
    storeState.connection.fromNode = { id: 'other-node' };

    render(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByTestId('target-target')).toHaveAttribute('data-position', 'left');
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-connectable', 'true');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'false');
  });

  it('keeps event nodes on the neutral shell and icon container', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Incoming"
        icon={<span>icon</span>}
        tone="event"
      />
    );

    expect(screen.getByTestId('node-shell')).toHaveClass('border-border', 'bg-card');
    expect(screen.getByTestId('node-shell-icon')).toHaveClass('text-[var(--accent-text)]');
    expect(screen.getByTestId('node-shell-icon')).not.toHaveClass('text-slate-700');
  });

  it('keeps command nodes on the neutral shell and icon container', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="MakeCall"
        icon={<span>icon</span>}
        tone="command"
      />
    );

    expect(screen.getByTestId('node-shell')).toHaveClass('border-border', 'bg-card');
    expect(screen.getByTestId('node-shell-icon')).toHaveClass('text-[var(--accent-text)]');
    expect(screen.getByTestId('node-shell-icon')).not.toHaveClass('text-slate-700');
  });

  it('uses a stronger shared selection shell when selected', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="MakeCall"
        icon={<span>icon</span>}
        tone="command"
        selected
      />
    );

    expect(screen.getByTestId('node-shell')).toHaveClass(
      'border-primary/55',
      'bg-primary/[0.08]',
      'ring-2',
      'dark:border-primary/50',
      'dark:bg-primary/12'
    );
    expect(screen.getByTestId('node-shell')).not.toHaveClass(
      'border-sky-400',
      'ring-emerald-200/80',
      'bg-sky-50/40'
    );
    expect(screen.getByTestId('node-shell-icon')).toHaveClass('text-[var(--accent-text)]');
    expect(screen.getByTestId('node-shell-icon')).not.toHaveClass('text-emerald-800');
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-class', expect.not.stringContaining('!bg-blue-500'));
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-class', expect.not.stringContaining('!bg-slate-700'));
    expect(screen.queryByTestId('node-shell-delete')).not.toBeInTheDocument();
  });

  it('applies the same stronger selection shell treatment to sip instance nodes', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Start"
        icon={<span>icon</span>}
        tone="sipInstance"
        selected
      />
    );

    expect(screen.getByTestId('node-shell')).toHaveClass(
      'border-primary/55',
      'ring-2',
      'dark:border-primary/50'
    );
    expect(screen.getByTestId('node-shell')).not.toHaveClass(
      'border-primary/80',
      'ring-sky-200/80',
      'bg-primary/[0.04]'
    );
    expect(screen.getByTestId('node-shell-icon')).toHaveClass('text-[var(--accent-text)]');
  });

  it('uses a tighter shell radius to better align with the XYFlow selection frame', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Timeout"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByTestId('node-shell')).toHaveClass('rounded-lg');
  });

  it('renders the title in a compact header strip without forcing uppercase', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByText('Answer')).toHaveClass('text-[11px]');
    expect(screen.getByText('Answer')).not.toHaveClass('uppercase');
    expect(screen.queryByTestId('node-shell-delete')).not.toBeInTheDocument();
    expect(screen.getByTestId('node-shell-header')).not.toHaveClass('border-b');
  });

  it('adds the header divider only when body content exists', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
        summary="Body content"
      />
    );

    expect(screen.getByTestId('node-shell-header')).toHaveClass('border-b');
  });

  it('makes running nodes visibly active without changing layout handles', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
        status="running"
      />
    );

    expect(screen.getByTestId('node-shell')).toHaveAttribute('data-execution-status', 'running');
    expect(screen.getByTestId('node-shell')).toHaveClass(
      'border-[var(--flow-active)]',
      'ring-4',
      'ring-[var(--flow-active-ring)]'
    );
    expect(screen.getByTestId('node-running-pulse')).toHaveClass('animate-pulse', 'border-[var(--flow-active)]');
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-connectable', 'true');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'true');
  });

  it('keeps non-running status badges intact', () => {
    deleteSelected.mockReset();
    deleteNode.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    const { rerender } = render(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
        status="completed"
      />
    );

    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('Done')).toHaveClass(
      'border-[var(--flow-success-border)]',
      'bg-[var(--flow-success-bg)]'
    );

    rerender(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
        status="failed"
      />
    );

    expect(screen.getByText('Issue')).toBeInTheDocument();
    expect(screen.getByText('Issue')).toHaveClass(
      'border-[var(--flow-failure-border)]',
      'bg-[var(--flow-failure-bg)]'
    );
  });

  it('deletes the current node from the context menu', () => {
    deleteSelected.mockReset();
    deleteNode.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    fireEvent.contextMenu(screen.getByTestId('builder-delete-context-menu'));

    expect(deleteNode).toHaveBeenCalledWith('node-1');
    expect(deleteSelected).not.toHaveBeenCalled();
  });
});
