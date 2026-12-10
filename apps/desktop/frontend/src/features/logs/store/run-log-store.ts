import { create } from 'zustand';

export type RunLogRequest = { runId?: string; testRunId?: number; sipCallId?: string };

export const useRunLogStore = create<{
  request: RunLogRequest | null;
  revision: number;
}>(() => ({ request: null, revision: 0 }));

export function openRunLog(request: RunLogRequest) {
  useRunLogStore.setState({ request: { ...request } });
}

export function refreshRunLogs() {
  useRunLogStore.setState((state) => ({ revision: state.revision + 1, request: null }));
}
