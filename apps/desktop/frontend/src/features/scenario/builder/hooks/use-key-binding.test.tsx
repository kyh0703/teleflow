import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Checkbox } from '@/components/ui/checkbox';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useKeyBinding } from './use-key-binding';

const mocks = {
  saveNow: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
  validateAndNotify: vi.fn(),
  copy: vi.fn(),
  cut: vi.fn(),
  paste: vi.fn(),
  deleteSelected: vi.fn(),
};

function TestHarness() {
  useKeyBinding();

  return (
    <div>
      <div id="xyflow" data-testid="flow-shortcut-target" tabIndex={0}>
        canvas
      </div>
      <button type="button">outside action</button>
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
    copy: mocks.copy,
    cut: mocks.cut,
    paste: mocks.paste,
  }),
}));

vi.mock('./use-delete', () => ({
  useDelete: () => ({
    canDelete: true,
    deleteSelected: mocks.deleteSelected,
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
  beforeEach(() => {
    mocks.saveNow.mockReset();
    mocks.undo.mockReset();
    mocks.redo.mockReset();
    mocks.validateAndNotify.mockReset();
    mocks.copy.mockReset();
    mocks.cut.mockReset();
    mocks.paste.mockReset();
    mocks.deleteSelected.mockReset();
  });

  it('does not assign any action to Space', () => {
    mocks.validateAndNotify.mockReturnValue(true);

    render(<TestHarness />);

    fireEvent.keyDown(window, { key: ' ' });

    expect(mocks.saveNow).not.toHaveBeenCalled();
    expect(mocks.undo).not.toHaveBeenCalled();
    expect(mocks.redo).not.toHaveBeenCalled();
  });

  it('runs save on ctrl+s', () => {
    mocks.validateAndNotify.mockReturnValue(true);

    render(<TestHarness />);

    fireEvent.keyDown(screen.getByLabelText('editor-input'), {
      key: 's',
      ctrlKey: true,
    });

    expect(mocks.saveNow).toHaveBeenCalledTimes(1);
  });

  it('still saves drafts on ctrl+s when validation fails', () => {
    mocks.validateAndNotify.mockReturnValue(false);

    render(<TestHarness />);

    fireEvent.keyDown(screen.getByLabelText('editor-input'), {
      key: 's',
      ctrlKey: true,
    });

    expect(mocks.saveNow).toHaveBeenCalledTimes(1);
  });

  it('handles copy, cut, and paste on keydown once', () => {
    render(<TestHarness />);
    const flowTarget = screen.getByTestId('flow-shortcut-target');

    fireEvent.keyDown(flowTarget, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(flowTarget, { key: 'x', ctrlKey: true });
    fireEvent.keyDown(flowTarget, { key: 'v', ctrlKey: true });

    expect(mocks.copy).toHaveBeenCalledTimes(1);
    expect(mocks.cut).toHaveBeenCalledTimes(1);
    expect(mocks.paste).toHaveBeenCalledTimes(1);
  });

  it('does not consume copy, cut, or paste outside the flow shortcut target', () => {
    render(<TestHarness />);
    const outsideButton = screen.getByRole('button', { name: 'outside action' });

    fireEvent.keyDown(outsideButton, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(outsideButton, { key: 'x', ctrlKey: true });
    fireEvent.keyDown(outsideButton, { key: 'v', ctrlKey: true });

    expect(mocks.copy).not.toHaveBeenCalled();
    expect(mocks.cut).not.toHaveBeenCalled();
    expect(mocks.paste).not.toHaveBeenCalled();
  });

  it('keeps deletion and undo on the canvas out of property controls and their open options', async () => {
    render(<>
      <TestHarness />
      <Checkbox aria-label="Record call" />
      <SelectField aria-label="Transport" defaultValue="ws">
        <SelectOption value="ws">WS</SelectOption>
        <SelectOption value="wss">WSS</SelectOption>
      </SelectField>
    </>);
    const transport = screen.getByRole('combobox');
    fireEvent.keyDown(screen.getByRole('checkbox'), { key: 'Delete' });
    fireEvent.keyDown(transport, { key: 'Backspace' });
    fireEvent.keyDown(transport, { key: 'Enter' });
    const option = await screen.findByRole('option', { name: 'WSS' });
    fireEvent.keyDown(option, { key: 'Delete' });
    fireEvent.keyDown(option, { key: 'z', ctrlKey: true });
    expect(mocks.deleteSelected).not.toHaveBeenCalled();
    expect(mocks.undo).not.toHaveBeenCalled();

    fireEvent.keyDown(option, { key: 'Escape' });
    const canvas = screen.getByTestId('flow-shortcut-target');
    fireEvent.keyDown(canvas, { key: 'Delete' });
    fireEvent.keyDown(canvas, { key: 'z', ctrlKey: true });
    expect(mocks.deleteSelected).toHaveBeenCalledTimes(1);
    expect(mocks.undo).toHaveBeenCalledTimes(1);
  });

  it('does not copy, cut, or paste while an editable field has focus', () => {
    render(<TestHarness />);
    const input = screen.getByLabelText('editor-input');

    fireEvent.keyDown(input, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(input, { key: 'x', ctrlKey: true });
    fireEvent.keyDown(input, { key: 'v', ctrlKey: true });

    expect(mocks.copy).not.toHaveBeenCalled();
    expect(mocks.cut).not.toHaveBeenCalled();
    expect(mocks.paste).not.toHaveBeenCalled();
  });
});
