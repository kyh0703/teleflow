import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useKeyBinding } from './use-key-binding';

const mocks = {
  saveNow: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
  validateAndNotify: vi.fn(),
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
    validateAndNotify: mocks.validateAndNotify,
  }),
}));

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const actual = await vi.importActual<typeof import('@/lib/i18n/messages')>('@/lib/i18n/messages');

  return {
    useI18n: () => ({
      locale: 'en',
      setLocale: vi.fn(),
      messages: actual.getTranslations('en'),
    }),
  };
});

describe('useKeyBinding shortcuts', () => {
  it('does not assign any action to Space', () => {
    mocks.saveNow.mockReset();
    mocks.undo.mockReset();
    mocks.redo.mockReset();
    mocks.validateAndNotify.mockReset();
    mocks.validateAndNotify.mockReturnValue(true);

    render(<TestHarness />);

    fireEvent.keyDown(window, { key: ' ' });

    expect(mocks.saveNow).not.toHaveBeenCalled();
    expect(mocks.undo).not.toHaveBeenCalled();
    expect(mocks.redo).not.toHaveBeenCalled();
  });

  it('runs save on ctrl+s', () => {
    mocks.saveNow.mockReset();
    mocks.validateAndNotify.mockReset();
    mocks.validateAndNotify.mockReturnValue(true);

    render(<TestHarness />);

    fireEvent.keyDown(screen.getByLabelText('editor-input'), {
      key: 's',
      ctrlKey: true,
    });

    expect(mocks.saveNow).toHaveBeenCalledTimes(1);
  });

  it('still saves drafts on ctrl+s when validation fails', () => {
    mocks.saveNow.mockReset();
    mocks.validateAndNotify.mockReset();
    mocks.validateAndNotify.mockReturnValue(false);

    render(<TestHarness />);

    fireEvent.keyDown(screen.getByLabelText('editor-input'), {
      key: 's',
      ctrlKey: true,
    });

    expect(mocks.saveNow).toHaveBeenCalledTimes(1);
  });
});
