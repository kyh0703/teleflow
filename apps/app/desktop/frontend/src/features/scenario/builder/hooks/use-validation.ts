import { useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import {
  useFlowEditorActions,
  useFlowEditorEdges,
  useFlowEditorNodes,
  useFlowEditorValidationErrors,
} from '../store/flow-editor-context';
import { validateScenario, type ValidationError } from '../lib/validation';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { START_SOURCE_TITLE } from '../types/scenario';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';

export function useValidation(live = false) {
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const { locale, messages } = useI18n();
  const copy = messages.flowEditor.validation;
  const pbxInstances = usePbxInstances();
  const validationErrors = useFlowEditorValidationErrors();
  const { setValidationErrors } = useFlowEditorActions();

  useEffect(() => {
    if (!live) return;
    const timer = window.setTimeout(() => {
      setValidationErrors(validateScenario(nodes, edges, {
        locale, pbxInstances, pbxConnection: messages.pbxConnection, sipHeaders: messages.sipHeaders, audioSource: messages.audioSource,
        poolRole: messages.poolRole,
      }));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [live, nodes, edges, locale, pbxInstances, messages, setValidationErrors]);

  /**
   * Run validation and store errors in the store.
   * Returns the array of validation errors.
   */
  const validate = (): ValidationError[] => {
    const errors = validateScenario(nodes, edges, {
      locale,
      pbxInstances,
      pbxConnection: messages.pbxConnection,
      sipHeaders: messages.sipHeaders,
      audioSource: messages.audioSource,
      poolRole: messages.poolRole,
    });
    setValidationErrors(errors);
    return errors;
  };

  /**
   * Run validation, store errors, and show toast notifications.
   * Returns true if valid (no errors), false otherwise.
   */
  const validateAndNotify = (onInvalid?: (nodeId: string) => void): boolean => {
    const errors = validate();

    if (errors.length === 0) {
      return true;
    }

    const firstNode = errors.find(error => error.nodeId)?.nodeId;
    if (firstNode) onInvalid?.(firstNode);

    // Group errors by type
    const errorsByType = errors.reduce(
      (acc, error) => {
        if (!acc[error.type]) {
          acc[error.type] = [];
        }
        acc[error.type].push(error);
        return acc;
      },
      {} as Record<string, ValidationError[]>
    );

    // Show toast for each error type
    Object.entries(errorsByType).forEach(([type, typeErrors]) => {
      const count = typeErrors.length;
      let title = '';
      let description = '';

      switch (type) {
        case 'cycle':
          title = copy.cycleTitle;
          description = count === 1
            ? copy.cycleDescriptionOne
            : formatMessage(copy.cycleDescriptionMany, { count });
          break;
        case 'isolated':
          title = copy.isolatedTitle;
          description = formatMessage(
            count === 1 ? copy.isolatedDescriptionOne : copy.isolatedDescriptionMany,
            { count, startSource: START_SOURCE_TITLE }
          );
          break;
        case 'instance-assignment':
          title = formatMessage(copy.instanceAssignmentTitle, { startSource: START_SOURCE_TITLE });
          description = formatMessage(
            count === 1 ? copy.instanceAssignmentDescriptionOne : copy.instanceAssignmentDescriptionMany,
            { count, startSource: START_SOURCE_TITLE }
          );
          break;
        case 'required-field':
          title = copy.requiredFieldsTitle;
          description = count === 1
            ? typeErrors[0].message
            : formatMessage(copy.requiredFieldsMultiple, { count, firstMessage: typeErrors[0].message });
          break;
      }

      toast.error(title, { description });
    });

    return false;
  };

  /**
   * Set of node IDs that have validation errors.
   * Used for highlighting nodes with errors.
   */
  const errorNodeIds = useMemo(() => {
    const ids = new Set<string>();
    validationErrors.forEach((error) => {
      if (error.nodeId) {
        ids.add(error.nodeId);
      }
    });
    return ids;
  }, [validationErrors]);

  return {
    validate,
    validateAndNotify,
    validationErrors,
    errorNodeIds,
  };
}
