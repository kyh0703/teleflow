import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { NodeShell } from './node-shell';

const storeState = {
  connection: {
    inProgress: false,
    fromNode: null as { id: string } | null,
  }
};

const modeState = {
  interactionMode: 'drag' as 'drag' | 'connect',
};

vi.mock('@xyflow/react', () => ({
  Position: {
    Left: 'left',
    Right: 'right',
    Top: 'top',
    Bottom: 'bottom',
  },
  useConnection: () => storeState.connection,
  useUpdateNodeInternals: () => vi.fn(),
}));

vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorInteractionMode: () => modeState.interactionMode,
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

describe('NodeShell easy-connect handles', () => {
  it('keeps overlay handles mounted but disabled in drag mode', () => {
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;
    modeState.interactionMode = 'drag';

    render(
      <NodeShell
        nodeId="node-1"
        category="Action / Command"
        title="Answer"
        icon={<span>icon</span>}
      />
    );

    expect(screen.getByTestId('target-target')).toHaveAttribute('data-connectable', 'false');
    expect(screen.getByTestId('source-source')).toHaveAttribute('data-connectable', 'false');
  });

  it('renders only the source handle in connect mode when target is disabled', () => {
    storeState.connection.inProgress = false;
    storeState.connection.fromNode = null;
    modeState.interactionMode = 'connect';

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

  it('hides the source handle while another node is starting a connection in connect mode', () => {
    storeState.connection.inProgress = true;
    storeState.connection.fromNode = { id: 'other-node' };
    modeState.interactionMode = 'connect';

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
    expect(screen.queryByTestId('source-source')).not.toBeInTheDocument();
  });
});
