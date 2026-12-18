import queryClient from '@/lib/query-client';
import { GetWorkspaces } from '../../../bindings/teleflow/apps/app/desktop/app';
import { initializeWorkspaceStorage } from './storage';

export const workspaceQuery = {
  queryKey: ['workspaces'] as const,
  queryFn: async () => {
    const state = await GetWorkspaces();
    if (!state.workspaces.some(w => w.id === state.activeId)) {
      throw new Error('Workspace selection not found');
    }
    initializeWorkspaceStorage(state.activeId);
    return state;
  },
  staleTime: Infinity,
  gcTime: Infinity,
};

export async function initializeWorkspace() {
  await queryClient.query(workspaceQuery);
}
