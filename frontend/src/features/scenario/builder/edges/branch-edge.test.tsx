import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Position, type EdgeProps } from '@xyflow/react';

import { BranchEdge } from './branch-edge';

const getBezierPath = vi.fn((_params: unknown) => ['M 16 24 C 32 24 64 96 128 96', 72, 60] as const);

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
  useExecutionEdgeAnimations: () => [],
  useExecutionActions: () => ({
    removeEdgeAnimation: vi.fn(),
  }),
}));

describe('BranchEdge', () => {
  it('renders a bezier path and preserves the arrow marker', () => {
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
    expect(screen.getByText('ok')).toHaveStyle({
      transform: 'translate(-50%, -50%) translate(72px, 50px)',
    });
  });
});
