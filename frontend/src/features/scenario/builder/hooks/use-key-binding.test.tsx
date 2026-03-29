import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useKeyBinding } from './use-key-binding';

const mocks = {
  saveNow: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
};

function TestHarness() {
  useKeyBinding();

  return (
    <div>
      <button type="button">canvas</button>
      <input aria-label="editor-input" />
    </div>
  );
}

vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorActions: () => ({
    saveNow: mocks.saveNow,
    undo: mocks.undo,
    redo: mocks.redo,
    setSelectedNode: vi.fn(),
  }),
}));

vi.mock('@/features/scenario/hooks/use-current-flow-scenario', () => ({
  useCurrentFlowScenario: () => ({
    scenarioId: 'scenario-1',
    scenarioName: 'Scenario 1',
    isFlowRoot: false,
    isFlowScenarioRoute: true,
  }),
}));

vi.mock('./use-copy-paste', () => ({
  useCopyPaste: () => ({
    copy: vi.fn(),
    cut: vi.fn(),
    paste: vi.fn(),
  }),
}));

vi.mock('./use-delete', () => ({
  useDelete: () => ({
    canDelete: false,
    deleteSelected: vi.fn(),
  }),
}));

vi.mock('./use-select', () => ({
  useSelect: () => ({
    selectAll: vi.fn(),
  }),
}));

vi.mock('./use-shortcut', () => ({
  useShortcut: vi.fn(),
}));

vi.mock('./use-validation', () => ({
  useValidation: () => ({
    validateAndNotify: vi.fn(),
  }),
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

describe('useKeyBinding interaction mode', () => {
  it('does not assign any action to Space', () => {
    mocks.saveNow.mockReset();
    mocks.undo.mockReset();
    mocks.redo.mockReset();

    render(<TestHarness />);

    fireEvent.keyDown(window, { key: ' ' });

    expect(mocks.saveNow).not.toHaveBeenCalled();
    expect(mocks.undo).not.toHaveBeenCalled();
    expect(mocks.redo).not.toHaveBeenCalled();
  });

  it('runs save on ctrl+s', () => {
    mocks.saveNow.mockReset();

    render(<TestHarness />);

    fireEvent.keyDown(screen.getByLabelText('editor-input'), {
      key: 's',
      ctrlKey: true,
    });

    expect(mocks.saveNow).toHaveBeenCalledTimes(1);
  });
});
