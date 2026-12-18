import { useCallback, useEffect, useRef, useState } from 'react';
import { Events } from '@wailsio/runtime';
import queryClient from '@/lib/query-client';
import { SelectWorkspace } from '../../../bindings/teleflow/apps/app/desktop/app';
import { isWorkspaceId } from './storage';

function blockShortcuts(event: KeyboardEvent) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function reloadDashboard() {
  window.location.replace('/');
}

export interface WorkspaceSwitch {
  select(id: string): Promise<void>;
  error: 'busy' | 'switchFailed' | undefined;
  reset(): void;
}

export function useWorkspaceSwitch(activeId: string | undefined): WorkspaceSwitch {
  const switching = useRef(false);
  const [error, setError] = useState<WorkspaceSwitch['error']>();
  const lock = useCallback((locked: boolean) => {
    switching.current = locked;
    document.body.inert = locked;
    if (locked) window.addEventListener('keydown', blockShortcuts, true);
    else window.removeEventListener('keydown', blockShortcuts, true);
  }, []);

  useEffect(() => {
    if (!activeId) return;
    const unsubscribe = Events.On('workspace:changed', ({ data }) => {
      if (switching.current || data === activeId || !isWorkspaceId(data)) return;
      lock(true);
      reloadDashboard();
    });
    return () => {
      unsubscribe();
      if (switching.current) lock(false);
    };
  }, [activeId, lock]);

  async function select(id: string) {
    if (!activeId || id === activeId || switching.current) return;
    if (queryClient.isMutating()) {
      setError('busy');
      return;
    }
    lock(true);
    setError(undefined);
    try {
      const updated = await SelectWorkspace(id);
      if (updated.activeId !== id) throw new Error('Workspace switch not confirmed');
    } catch (cause) {
      lock(false);
      setError(String(cause).includes('stop active') ? 'busy' : 'switchFailed');
      return;
    }
    reloadDashboard();
  }

  return { select, error, reset: () => setError(undefined) };
}
