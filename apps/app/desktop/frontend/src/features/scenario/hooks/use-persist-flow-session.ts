import { useCallback } from 'react';
import { toast } from 'sonner';
import { useOptionalFlowEditorContext } from '../builder/store/flow-editor-context';
import { validateScenario } from '../builder/lib/validation';
import { useCurrentFlowScenario } from './use-current-flow-scenario';
import { useScenarioIsDirty } from '../store/scenario-store';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';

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
  const { messages } = useI18n();
  const copy = messages.flowEditor;
  const isDirty = useScenarioIsDirty();
  const flowEditorContext = useOptionalFlowEditorContext();
  const pbxInstances = usePbxInstances();

  return useCallback(async (options: PersistFlowSessionOptions = {}) => {
    if (!scenarioId || (!isDirty && !options.force)) {
      return true;
    }

    if (!flowEditorContext) {
      toast.error(copy.unableToSaveBeforeLeave);
      return false;
    }

    if (options.validate) {
      const errors = validateScenario(flowEditorContext.nodes, flowEditorContext.edges, {
        pbxInstances,
        pbxConnection: messages.pbxConnection,
        sipHeaders: messages.sipHeaders,
        audioSource: messages.audioSource,
        poolRole: messages.poolRole,
      });
      flowEditorContext.actions.setValidationErrors(errors);

      if (errors.length > 0) {
        toast.error(copy.validation.requiredFieldsTitle, {
          description: errors[0].message,
        });
        return false;
      }
    }

    try {
      await flowEditorContext.actions.saveNow({ force: options.force });
      return true;
    } catch (error) {
      toast.error(formatMessage(copy.errors.saveCurrentFailed, { error: getErrorMessage(error) }));
      return false;
    }
  }, [copy, flowEditorContext, isDirty, messages.audioSource, messages.pbxConnection, messages.poolRole, messages.sipHeaders, pbxInstances, scenarioId]);
}
