import { useEffect } from 'react';
import { useExecutionActions, useExecutionStore } from '../store/execution-store';
import { IsRunning } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';

export function useEngineRunningSync(scenarioId: string | null) {
  const { syncEngineRunningState } = useExecutionActions();

  useEffect(() => {
    let active = true;
    let requestId = 0;

    const sync = async () => {
      requestId += 1;
      const currentRequestId = requestId;
      const observedEpoch = useExecutionStore.getState().engineSyncEpoch;
      let running = false;
      try {
        running = await IsRunning();
      } catch {
        running = false;
      }

      if (!active) {
        return;
      }

      if (currentRequestId !== requestId) {
        return;
      }

      syncEngineRunningState(running, scenarioId, observedEpoch);
    };

    void sync();

    const timer = window.setInterval(() => {
      void sync();
    }, 1000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [scenarioId, syncEngineRunningState]);
}
