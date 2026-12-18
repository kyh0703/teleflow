import { useEffect } from 'react';
import { toast } from 'sonner';
import { useFlowEditorActions } from '../store/flow-editor-context';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { useCopyPaste } from './use-copy-paste';
import { useDelete } from './use-delete';
import { useSelect } from './use-select';
import { useShortcut } from './use-shortcut';
import { useValidation } from './use-validation';

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest('input, textarea, select, [role=combobox], [role=checkbox], [role=listbox]') !== null)
  );
}

function isFlowShortcutTarget(target: EventTarget | null): boolean {
  const flowRoot = document.getElementById('xyflow');

  if (!flowRoot) {
    return false;
  }

  if (target instanceof Node && flowRoot.contains(target)) {
    return true;
  }

  const activeElement = document.activeElement;

  return activeElement instanceof Node && flowRoot.contains(activeElement);
}

export function useKeyBinding(readOnly = false) {
  const { scenarioId: currentScenarioId } = useCurrentFlowScenario();
  const { messages } = useI18n();
  const editorCopy = messages.flowEditor;
  const { saveNow, undo, redo, setSelectedNode } = useFlowEditorActions();
  const { validateAndNotify } = useValidation();
  const { selectAll } = useSelect();
  const { copy, cut, paste } = useCopyPaste();
  const { canDelete, deleteSelected } = useDelete();

  useShortcut(['Meta+a', 'Control+a'], () => {
    if (readOnly || document.querySelector('[role=dialog],[role=menu]')) return;
    setSelectedNode(null);
    selectAll();
  });

  useEffect(() => {
    const handleKeyDown = async (event: KeyboardEvent) => {
      if (readOnly || event.defaultPrevented || document.querySelector('[role=dialog],[role=menu]')) return;
      const key = event.key.toLowerCase();
      const hasModifier = event.ctrlKey || event.metaKey;
      const isEditable = isEditableTarget(event.target);

      if (hasModifier && key === 's') {
        event.preventDefault();

        if (!currentScenarioId) {
          toast.error(editorCopy.createOrSelectScenarioFirst);
          return;
        }

        validateAndNotify();

        try {
          await saveNow();
          toast.success(editorCopy.saveSuccess);
        } catch (error) {
          toast.error(formatMessage(editorCopy.errors.saveFailed, { error: String(error) }));
        }

        return;
      }

      if (isEditable) {
        return;
      }

      if (hasModifier && key === 'c' && isFlowShortcutTarget(event.target)) {
        event.preventDefault();
        copy();
        return;
      }

      if (hasModifier && key === 'x' && isFlowShortcutTarget(event.target)) {
        event.preventDefault();
        cut();
        return;
      }

      if (hasModifier && key === 'v' && isFlowShortcutTarget(event.target)) {
        event.preventDefault();
        paste();
        return;
      }

      if (hasModifier && key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
        return;
      }

      if ((hasModifier && key === 'z' && event.shiftKey) || (event.ctrlKey && key === 'y')) {
        event.preventDefault();
        redo();
        return;
      }

      if ((key === 'delete' || key === 'backspace') && canDelete) {
        event.preventDefault();
        deleteSelected();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    readOnly,
    canDelete,
    copy,
    currentScenarioId,
    cut,
    deleteSelected,
    editorCopy,
    paste,
    redo,
    saveNow,
    undo,
    validateAndNotify,
  ]);
}
