import { toast } from 'sonner';
import { runTransientMutation } from '@/lib/query-client';
import { refreshRegisterProfiles } from '@/features/register-profiles/api';
import { useAppSettingsStore } from '@/features/settings/store/app-settings-store';
import { useScenarioStore } from '../store/scenario-store';
import {
  HistoryError, prepareRestore, recordScenarioSave, removeScenarioHistory, type ScenarioHistory,
} from '../scenario-history';
import {
  CreateScenario,
  SaveScenario,
  LoadScenario,
  ListScenarios,
  DeleteScenario,
  RenameScenario,
} from '../../../../bindings/teleflow/internal/adapters/wails/binding/scenariobinding';
import type {
  ScenarioDTO,
  ScenarioListItemDTO,
} from '../../../../bindings/teleflow/internal/adapters/wails/binding/models';

export type ScenarioListItem = ScenarioListItemDTO;
export type Scenario = ScenarioDTO;

const writes = new Map<string, { pending: Promise<unknown>; restore: boolean }>();

async function writeScenario<T>(id: string, restore: boolean, operation: (before: Scenario) => Promise<T>) {
  const previous = writes.get(id);
  if (previous && (previous.restore || restore)) throw new HistoryError('stale');
  const pending = runTransientMutation(['scenario-write', id], async () => {
    if (previous) await previous.pending;
    const before = await LoadScenario(id);
    if (!before) throw new HistoryError('stale');
    return operation(before);
  });
  writes.set(id, { pending, restore });
  try {
    return await pending;
  } finally {
    if (writes.get(id)?.pending === pending) writes.delete(id);
  }
}

async function commit(id: string, before: Scenario, flow: string, restoredFrom?: number) {
  await SaveScenario(id, flow);
  try {
    recordScenarioSave(id, before, flow, restoredFrom);
  } catch {
    toast.error(() => useAppSettingsStore.getState().locale === 'ko'
      ? '시나리오는 저장했지만 버전 기록을 남기지 못했습니다. 로컬 저장 공간과 접근 권한을 확인하세요.'
      : 'Scenario saved, but version history was not updated. Check local storage space and permissions.',
    { id: 'scenario-history-write' });
  }
}

function saveScenario(id: string, flow: string) {
  return writeScenario(id, false, before => commit(id, before, flow));
}

function restoreScenario(view: ScenarioHistory, version: number) {
  const { id } = view;
  return writeScenario(id, true, async saved => {
    const status = useScenarioStore.getState().saveStatusByScenarioId[id];
    if (status && status !== 'saved') throw new HistoryError('stale');
    const flow = prepareRestore(view, version, saved);
    await commit(id, saved, flow, version);
    return flow;
  });
}

export function useScenarioApi() {
  const createScenario = async (name: string): Promise<Scenario> => {
    try {
      const scenario = await CreateScenario(name);
      if (!scenario) {
        throw new Error('Scenario creation returned no scenario.');
      }
      return scenario;
    } catch (error) {
      console.error('Failed to create scenario:', error);
      throw error;
    }
  };

  const loadScenario = async (id: string): Promise<Scenario> => {
    try {
      const scenario = await LoadScenario(id);
      if (!scenario) {
        throw new Error('Scenario load returned no scenario.');
      }
      void refreshRegisterProfiles();
      return scenario;
    } catch (error) {
      console.error('Failed to load scenario:', error);
      throw error;
    }
  };

  const listScenarios = async (): Promise<ScenarioListItem[]> => {
    try {
      const scenarios = await ListScenarios();
      return scenarios;
    } catch (error) {
      console.error('Failed to list scenarios:', error);
      throw error;
    }
  };

  const deleteScenario = async (id: string): Promise<void> => {
    try {
      const writing = writes.get(id);
      if (writing) await writing.pending;
      await DeleteScenario(id);
    } catch (error) {
      console.error('Failed to delete scenario:', error);
      throw error;
    }
    try {
      removeScenarioHistory(id);
    } catch {
      toast.error(useAppSettingsStore.getState().locale === 'ko'
        ? '시나리오는 삭제했지만 로컬 버전 기록을 지우지 못했습니다.'
        : 'Scenario deleted, but local version history could not be removed.');
    }
  };

  const renameScenario = async (id: string, newName: string): Promise<void> => {
    try {
      await RenameScenario(id, newName);
    } catch (error) {
      console.error('Failed to rename scenario:', error);
      throw error;
    }
  };

  return {
    createScenario,
    saveScenario,
    restoreScenario,
    loadScenario,
    listScenarios,
    deleteScenario,
    renameScenario,
  };
}
