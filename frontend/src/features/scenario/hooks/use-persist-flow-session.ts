import { useCallback } from 'react';
import { toast } from 'sonner';
import { useOptionalFlowEditorContext } from '../builder/store/flow-editor-context';
import { validateScenario } from '../builder/lib/validation';
import { useCurrentFlowScenario } from './use-current-flow-scenario';
import { useScenarioIsDirty } from '../store/scenario-store';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';

interface PersistFlowSessionOptions {
  force?: boolean;
  validate?: boolean;
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return String(error);
}

export function usePersistFlowSession() {
  const { scenarioId } = useCurrentFlowScenario();
  const isDirty = useScenarioIsDirty();
  const flowEditorContext = useOptionalFlowEditorContext();
  const pbxInstances = usePbxInstances();

  return useCallback(async (options: PersistFlowSessionOptions = {}) => {
    if (!scenarioId || (!isDirty && !options.force)) {
      return true;
    }

    if (!flowEditorContext) {
      toast.error('Unable to save the current scenario before leaving the editor.');
      return false;
    }

    if (options.validate) {
      const errors = validateScenario(flowEditorContext.nodes, flowEditorContext.edges, { pbxInstances });
      flowEditorContext.actions.setValidationErrors(errors);

      if (errors.length > 0) {
        toast.error('Required fields missing', {
          description: errors[0].message,
        });
        return false;
      }
    }

    try {
      await flowEditorContext.actions.saveNow({ force: options.force });
      return true;
    } catch (error) {
      toast.error(`Failed to save current scenario: ${getErrorMessage(error)}`);
      return false;
    }
  }, [flowEditorContext, isDirty, pbxInstances, scenarioId]);
}
