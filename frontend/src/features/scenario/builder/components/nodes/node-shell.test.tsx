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
    expect(screen.getByTestId('node-shell-delete')).toBeEnabled();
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

    expect(screen.getByTestId('node-shell')).not.toHaveClass('border-amber-200/80');
    expect(screen.getByTestId('node-shell-icon')).toHaveClass('text-slate-700');
    expect(screen.getByTestId('node-shell-icon')).not.toHaveClass('text-amber-700');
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

    expect(screen.getByTestId('node-shell')).not.toHaveClass('border-emerald-300/80');
    expect(screen.getByTestId('node-shell-icon')).toHaveClass('text-slate-700');
    expect(screen.getByTestId('node-shell-icon')).not.toHaveClass('text-emerald-800');
  });

  it('keeps only a neutral dashed outline when selected', () => {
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

    expect(screen.getByTestId('node-shell')).toHaveClass('border-dashed', 'border-slate-300');
    expect(screen.getByTestId('node-shell')).not.toHaveClass('ring-primary/20', 'ring-emerald-200/80', 'bg-primary/[0.04]');
    expect(screen.getByTestId('node-shell-icon')).toHaveClass('text-slate-700');
    expect(screen.getByTestId('node-shell-icon')).not.toHaveClass('text-primary', 'text-emerald-800');
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-class', expect.not.stringContaining('!bg-primary'));
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-class', expect.not.stringContaining('!bg-primary'));
    expect(screen.getByTestId('node-shell-delete')).toBeEnabled();
  });

  it('applies the same selected shell treatment to sip instance nodes', () => {
    deleteSelected.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="SIP Instance"
        icon={<span>icon</span>}
        tone="sipInstance"
        selected
      />
    );

    expect(screen.getByTestId('node-shell')).toHaveClass('border-dashed', 'border-slate-300');
    expect(screen.getByTestId('node-shell')).not.toHaveClass('border-primary/80', 'ring-primary/20', 'bg-primary/[0.04]', 'border-sky-400', 'ring-sky-200/80');
    expect(screen.getByTestId('node-shell-icon')).toHaveClass('text-sky-700');
  });

  it('renders the title in a compact header strip with a divider', () => {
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

    expect(screen.getByText('Answer')).toHaveClass('text-[11px]', 'uppercase');
    expect(screen.getByTestId('node-shell-delete')).toHaveAttribute('title', 'Delete');
    expect(screen.getByTestId('node-shell-delete').querySelector('svg')).toHaveClass('lucide-x');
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

  it('keeps the running ring without rendering a Running badge', () => {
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

    expect(screen.getByTestId('node-shell')).toHaveClass('ring-amber-200');
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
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

    rerender(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
        status="failed"
      />
    );

    expect(screen.getByText('Issue')).toBeInTheDocument();
  });

  it('deletes the current node even when it is not selected', () => {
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

    fireEvent.click(screen.getByTestId('node-shell-delete'));

    expect(deleteNode).toHaveBeenCalledWith('node-1');
    expect(deleteSelected).not.toHaveBeenCalled();
  });

  it('deletes the current node when it is selected', () => {
    deleteSelected.mockReset();
    deleteNode.mockReset();
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        title="Answer"
        icon={<span>icon</span>}
        selected
      />
    );

    fireEvent.click(screen.getByTestId('node-shell-delete'));

    expect(deleteNode).toHaveBeenCalledWith('node-1');
    expect(deleteSelected).not.toHaveBeenCalled();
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
