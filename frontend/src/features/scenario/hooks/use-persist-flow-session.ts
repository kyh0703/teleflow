import { useCallback } from 'react';
import { toast } from 'sonner';
import { useOptionalFlowEditorActions } from '../builder/store/flow-editor-context';
import { useCurrentFlowScenario } from './use-current-flow-scenario';
import { useScenarioIsDirty } from '../store/scenario-store';

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return String(error);
}

export function usePersistFlowSession() {
  const { scenarioId } = useCurrentFlowScenario();
  const isDirty = useScenarioIsDirty();
  const flowEditorActions = useOptionalFlowEditorActions();

  return useCallback(async () => {
    if (!scenarioId || !isDirty) {
      return true;
    }

    if (!flowEditorActions) {
      toast.error('Unable to save the current scenario before leaving the editor.');
      return false;
    }

    try {
      await flowEditorActions.saveNow();
      return true;
    } catch (error) {
      toast.error(`Failed to save current scenario: ${getErrorMessage(error)}`);
      return false;
    }
  }, [flowEditorActions, isDirty, scenarioId]);
}
