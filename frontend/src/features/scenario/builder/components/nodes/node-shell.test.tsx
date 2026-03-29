import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { NodeShell } from './node-shell';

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
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        category="Action / Command"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByTestId('target-target')).toHaveAttribute('data-position', 'left');
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-connectable', 'true');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-position', 'right');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'true');
  });

  it('renders only the source handle when target is disabled', () => {
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;

    render(
      <NodeShell
        nodeId="node-1"
        category="SIP / Instance"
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
    storeState.connection.inProgress = true;
    storeState.connection.fromNode = { id: 'other-node' };

    render(
      <NodeShell
        nodeId="node-1"
        category="Action / Command"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByTestId('target-target')).toHaveAttribute('data-position', 'left');
    expect(screen.getByTestId('target-target')).toHaveAttribute('data-connectable', 'true');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'false');
  });
});
