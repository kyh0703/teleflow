import { useEffect } from 'react';
import { useExecutionActions } from '../store/execution-store';
import { IsRunning } from '../../../../wailsjs/go/binding/EngineBinding';

export function useEngineRunningSync(scenarioId: string | null) {
  const { syncEngineRunningState } = useExecutionActions();

  useEffect(() => {
    let active = true;

    const sync = async () => {
      let running = false;
      try {
        running = await IsRunning();
      } catch {
        running = false;
      }

      if (!active) {
        return;
      }

      syncEngineRunningState(running, scenarioId);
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
