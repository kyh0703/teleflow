import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useKeyBinding } from './use-key-binding';

const mocks = {
  interactionMode: 'drag' as 'drag' | 'connect',
  setInteractionMode: vi.fn(),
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
  useFlowEditorInteractionMode: () => mocks.interactionMode,
  useFlowEditorActions: () => ({
    saveNow: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    setSelectedNode: vi.fn(),
    setInteractionMode: mocks.setInteractionMode,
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
  it('toggles connect mode with Space on non-editable targets', () => {
    mocks.interactionMode = 'drag';
    mocks.setInteractionMode.mockReset();

    render(<TestHarness />);

    fireEvent.keyDown(window, { key: ' ' });

    expect(mocks.setInteractionMode).toHaveBeenCalledWith('connect');
  });

  it('ignores Space while an input is focused', () => {
    mocks.interactionMode = 'drag';
    mocks.setInteractionMode.mockReset();

    render(<TestHarness />);

    fireEvent.keyDown(screen.getByLabelText('editor-input'), {
      key: ' ',
    });

    expect(mocks.setInteractionMode).not.toHaveBeenCalled();
  });
});
