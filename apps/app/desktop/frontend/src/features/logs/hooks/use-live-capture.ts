import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { captureApi, type Config, type Snapshot } from '../capture-api';

type Operation = 'loading' | 'starting' | 'stopping';
export type CaptureView = {
  snapshot?: Snapshot;
  pending?: Operation;
  error?: string;
  needsRefresh?: boolean;
};

function activeId(snapshot?: Snapshot) {
  return snapshot?.state === 'connecting' || snapshot?.state === 'running' ? snapshot.id : '';
}

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

export function useLiveCapture() {
  const [view, setView] = useState<CaptureView | null>(null);
  const generation = useRef(0);
  const session = useRef(Promise.resolve(''));
  const id = activeId(view?.snapshot);

  function run(pending: Operation, request: () => Promise<Snapshot>) {
    const current = ++generation.current;
    setView((previous) => ({ pending, snapshot: pending === 'starting' ? undefined : previous?.snapshot }));
    session.current = session.current.then(async (previousId) => {
      if (generation.current !== current) return previousId;
      try {
        const snapshot = await request();
        if (generation.current === current) setView({ snapshot });
        return activeId(snapshot);
      } catch (cause) {
        if (generation.current === current) {
          setView((previous) => ({ snapshot: previous?.snapshot, error: errorMessage(cause), needsRefresh: pending === 'loading' }));
        }
        return previousId;
      }
    });
  }

  const release = useCallback(() => {
    generation.current++;
    session.current = session.current.then(async (active) => {
      if (active) {
        try { await captureApi.stop(active); }
        catch (cause) { toast.error(errorMessage(cause)); }
      }
      return '';
    });
  }, []);
  useEffect(() => release, [release]);

  useEffect(() => {
    if (!id || view?.pending || view?.error) return;
    const current = generation.current;
    const timer = window.setTimeout(async () => {
      try {
        const snapshot = await captureApi.snapshot();
        if (generation.current !== current) return;
        session.current = Promise.resolve(activeId(snapshot));
        setView({ snapshot });
      } catch (cause) {
        if (generation.current === current) setView({ snapshot: view?.snapshot, error: errorMessage(cause), needsRefresh: true });
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [id, view]);

  const restore = () => run('loading', captureApi.snapshot);
  return {
    view, restore, active: Boolean(id),
    onOpenChange(open: boolean) {
      if (open) restore();
      else { release(); setView(null); }
    },
    start: (config: Config) => run('starting', () => captureApi.start(config)),
    stop: () => run('stopping', () => captureApi.stop(id)),
  };
}
