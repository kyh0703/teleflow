import { useMemo } from 'react';
import { toast } from 'sonner';
import {
  useFlowEditorActions,
  useFlowEditorEdges,
  useFlowEditorNodes,
  useFlowEditorValidationErrors,
} from '../store/flow-editor-context';
import { validateScenario, type ValidationError } from '../lib/validation';
import {
  usePbxInstances,
  usePbxSettingsLoaded,
  usePbxSettingsLoadError,
} from '@/features/settings/store/app-settings-store';

export function useValidation() {
  const nodes = useFlowEditorNodes();
  const edges = useFlowEditorEdges();
  const pbxInstances = usePbxInstances();
  const pbxSettingsLoaded = usePbxSettingsLoaded();
  const pbxSettingsLoadError = usePbxSettingsLoadError();
  const validationErrors = useFlowEditorValidationErrors();
  const { setValidationErrors } = useFlowEditorActions();

  /**
   * Run validation and store errors in the store.
   * Returns the array of validation errors.
   */
  const validate = (): ValidationError[] => {
    const errors = validateScenario(nodes, edges, { pbxInstances, pbxSettingsLoaded });
    setValidationErrors(errors);
    return errors;
  };

  /**
   * Run validation, store errors, and show toast notifications.
   * Returns true if valid (no errors), false otherwise.
   */
  const validateAndNotify = (): boolean => {
    if (!pbxSettingsLoaded) {
      toast.error(
        pbxSettingsLoadError
          ? `PBX settings failed to load: ${pbxSettingsLoadError}`
          : 'PBX settings are still loading'
      );
      return false;
    }

    const errors = validate();

    if (errors.length === 0) {
      toast.success('Validation passed', {
        description: 'Scenario is valid and ready to execute',
      });
      return true;
    }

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
          title = 'Cycle detected';
          description = `${count} node${count > 1 ? 's are' : ' is'} part of a cycle`;
          break;
        case 'isolated':
          title = 'Isolated nodes';
          description = `${count} node${count > 1 ? 's are' : ' is'} not connected to Start`;
          break;
        case 'instance-assignment':
          title = 'Missing start assignment';
          description = `${count} node${count > 1 ? 's need' : ' needs'} to be assigned to Start`;
          break;
        case 'required-field':
          title = 'Required fields missing';
          description = count === 1
            ? typeErrors[0].message
            : `${count} nodes have missing required fields. First: ${typeErrors[0].message}`;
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
    errorNodeIds,
  };
}
