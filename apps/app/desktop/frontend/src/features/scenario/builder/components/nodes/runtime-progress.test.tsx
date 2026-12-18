import { ReactFlowProvider } from '@xyflow/react';
import type * as WailsRuntime from '@wailsio/runtime';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { I18nProvider } from '@/lib/i18n/provider';
import { EventNode } from './event-node';

const listeners = new Map<string, (event: unknown) => void>();
vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...await importOriginal<typeof WailsRuntime>(),
  Events: { On: (name: string, fn: (event: unknown) => void) => listeners.set(name, fn), Off: () => listeners.clear() },
}));
vi.mock('../../store/flow-editor-context', () => ({
  useFlowEditorLoadedScenarioId: () => 'calls',
  useFlowEditorValidationErrors: () => [],
}));
vi.mock('../limit-handle', () => ({ LimitHandle: () => null }));

function emit(name: string, data: object) {
  act(() => { listeners.get(`scenario:${name}`)!({ data }); });
}

function transition(newState: 'running' | 'completed' | 'failed', timestamp: number) {
  emit('node-state', { nodeId: 'answer', previousState: newState === 'running' ? 'pending' : 'running', newState, timestamp });
}

beforeEach(() => {
  useExecutionStore.getState().actions.startListening();
  render(<I18nProvider><ReactFlowProvider>
    <EventNode type="event" id="answer" data={{ event: 'Connected', label: 'Connected' }}
      selected={false} dragging={false} draggable selectable deletable isConnectable positionAbsoluteX={0} positionAbsoluteY={0} zIndex={0} />
  </ReactFlowProvider></I18nProvider>);
  emit('started', { scenarioId: 'calls', timestamp: 1 });
});

afterEach(() => {
  const { actions } = useExecutionStore.getState();
  actions.stopListening();
  act(() => actions.reset());
});

it('keeps a step active for simultaneous calls and counts actual outcomes, including recoverable failures', () => {
  transition('running', 2);
  transition('running', 2);
  transition('failed', 3);
  expect(screen.getByTestId('node-shell')).toHaveAttribute('aria-current', 'step');
  expect(screen.getByRole('status')).toHaveTextContent(/Processed 1/);
  transition('completed', 4);
  expect(screen.getByTestId('node-shell')).not.toHaveAttribute('aria-current');
  expect(screen.getByRole('status')).toHaveTextContent(/Processed 2/);
  expect(screen.getByRole('status')).toHaveAttribute('title', expect.stringContaining('Failed 1'));
  emit('completed', { scenarioId: 'calls', timestamp: 5 });
  expect(screen.getByRole('status')).toHaveTextContent(/Processed 2/);
  emit('started', { scenarioId: 'other', timestamp: 6 });
  transition('running', 7);
  expect(screen.queryByRole('status')).toBeNull();
  emit('started', { scenarioId: 'calls', timestamp: 8 });
  transition('running', 9);
  expect(screen.getByRole('status')).toHaveTextContent(/Processed 0/);
});

it('does not count a scenario termination as a processed step or leave the node active', () => {
  transition('running', 2);
  transition('completed', 3);
  transition('running', 4);
  emit('failed', { timestamp: 5, error: 'registration failed' });
  expect(screen.getByTestId('node-shell')).not.toHaveAttribute('aria-current');
  expect(screen.getByRole('status')).toHaveTextContent(/Processed 1/);
  emit('stopped', { timestamp: 6 });
  expect(screen.queryByRole('status')).toBeNull();
});
