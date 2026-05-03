import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Position, type EdgeProps } from '@xyflow/react';

import { BranchEdge } from './branch-edge';

const getBezierPath = vi.fn((_params: unknown) => ['M 16 24 C 32 24 64 96 128 96', 72, 60] as const);
const deleteEdge = vi.fn();
const edgeAnimationState = {
  animations: [] as Array<{ id: string; edgeId: string; duration: number }>,
};

vi.mock('@xyflow/react', () => ({
  BaseEdge: ({
    path,
    markerEnd,
    markerStart,
    style,
  }: {
    path: string;
    markerEnd?: string;
    markerStart?: string;
    style?: Record<string, string | number | undefined>;
  }) => (
    <div
      data-testid="base-edge"
      data-path={path}
      data-marker-end={markerEnd}
      data-marker-start={markerStart}
      data-stroke={String(style?.stroke)}
      data-stroke-width={String(style?.strokeWidth)}
      data-stroke-dasharray={String(style?.strokeDasharray)}
    />
  ),
  EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Position: {
    Left: 'left',
    Right: 'right',
  },
  getBezierPath: (params: unknown) => getBezierPath(params),
}));

vi.mock('@/features/execution/store/execution-store', () => ({
  useExecutionEdgeAnimations: () => edgeAnimationState.animations,
}));

vi.mock('../hooks/use-delete', () => ({
  useDelete: () => ({
    deleteEdge,
  }),
}));

vi.mock('../components/builder-delete-context-menu', () => ({
  BuilderDeleteContextMenu: ({
    children,
    onDelete,
  }: {
    children: React.ReactNode;
    onDelete: () => void;
  }) => (
    <g data-testid="builder-delete-context-menu" onContextMenu={() => onDelete()}>
      {children}
    </g>
  ),
}));

describe('BranchEdge', () => {
  it('renders a continuous stream overlay while the edge is active', () => {
    edgeAnimationState.animations = [{ id: 'edge-1', edgeId: 'edge-1', duration: 1200 }];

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
      selected: false,
      type: 'branch',
    };

    render(<BranchEdge {...props} />);

    expect(screen.getByTestId('branch-edge-active-stream')).toHaveAttribute('stroke', '#0071e3');
    expect(screen.getByTestId('branch-edge-active-stream')).toHaveAttribute(
      'stroke-dasharray',
      '8 14'
    );
  });

  it('renders a bezier path and preserves the arrow marker', () => {
    edgeAnimationState.animations = [];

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
      selected: false,
      data: {
        condition: 'ok',
      },
      markerEnd: 'url(#arrow)',
      type: 'branch',
    };

    render(<BranchEdge {...props} />);

    expect(getBezierPath).toHaveBeenCalledWith({
      sourceX: 16,
      sourceY: 24,
      sourcePosition: Position.Right,
      targetX: 128,
      targetY: 96,
      targetPosition: Position.Left,
    });
    expect(screen.getByTestId('base-edge')).toHaveAttribute('data-path', 'M 16 24 C 32 24 64 96 128 96');
    expect(screen.getByTestId('base-edge')).toHaveAttribute('data-marker-end', 'url(#arrow)');
    expect(screen.getByTestId('base-edge')).toHaveAttribute('data-stroke', '#0071e3');
    expect(screen.getByText('ok')).toHaveStyle({
      background: '#0071e3',
      color: '#ffffff',
      transform: 'translate(-50%, -50%) translate(72px, 50px)',
    });
  });

  it('uses a stronger highlight stroke when selected', () => {
    edgeAnimationState.animations = [];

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
      selected: true,
      type: 'branch',
    };

    render(<BranchEdge {...props} />);

    expect(screen.getByTestId('base-edge')).toHaveAttribute('data-stroke', '#0066cc');
    expect(screen.getByTestId('base-edge')).toHaveAttribute('data-stroke-width', '2.5');
    expect(screen.getByTestId('base-edge')).toHaveAttribute('data-stroke-dasharray', '6 4');
  });

  it('uses the design red role for failure branches while keeping labels readable', () => {
    edgeAnimationState.animations = [];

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
      selected: false,
      data: {
        branchType: 'failure',
      },
      type: 'branch',
    };

    render(<BranchEdge {...props} />);

    expect(screen.getByTestId('base-edge')).toHaveAttribute('data-stroke', '#b42318');
    expect(screen.getByTestId('base-edge')).toHaveAttribute('data-stroke-dasharray', '6 6');
    expect(screen.getByText('failure')).toHaveStyle({
      background: '#ffe5e0',
      color: '#7a1f15',
    });
  });

  it('deletes the current edge from the context menu', () => {
    edgeAnimationState.animations = [];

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
      selected: false,
      type: 'branch',
    };

    render(<BranchEdge {...props} />);

    screen.getByTestId('builder-delete-context-menu').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true })
    );

    expect(deleteEdge).toHaveBeenCalledWith('edge-1');
  });
});
