import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { NodeShell } from './node-shell';

const storeState = {
  connection: {
    fromHandle: null as { nodeId: string } | null,
  },
};

vi.mock('@xyflow/react', () => ({
  Position: {
    Left: 'left',
    Right: 'right',
    Top: 'top',
    Bottom: 'bottom',
  },
  useStore: (selector: (state: typeof storeState) => unknown) => selector(storeState),
}));

vi.mock('../limit-handle', () => ({
  LimitHandle: ({
    className,
    id,
    type,
    position,
  }: {
    className?: string;
    id: string;
    type: string;
    position: string;
  }) => <div data-testid={`${type}-${id}`} data-position={position} data-class={className} />,
}));

describe('NodeShell easy-connect handles', () => {
  it('renders target on the left and source on the right', () => {
    storeState.connection.fromHandle = null;

    render(
      <NodeShell
        nodeId="node-1"
        category="Action / Command"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByTestId('target-target')).toHaveAttribute('data-position', 'left');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-position', 'right');
  });

  it('hides the target handle when requested', () => {
    storeState.connection.fromHandle = null;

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
    expect(screen.getByTestId('source-source')).toBeInTheDocument();
  });

  it('hides the source handle while another node is starting a connection', () => {
    storeState.connection.fromHandle = { nodeId: 'other-node' };

    render(
      <NodeShell
        nodeId="node-1"
        category="Action / Command"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByTestId('target-target')).toBeInTheDocument();
    expect(screen.queryByTestId('source-source')).not.toBeInTheDocument();
  });
});
