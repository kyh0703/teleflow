import { create } from 'zustand';
import { logApi } from '../api';

export type RunLogRequest = { runId?: string; testRunId?: number; sipCallId?: string };
export type CompareRunLogRequest = { baseRunId?: string; otherRunId?: string; baseTestRunId?: number; otherTestRunId?: number };
type Comparison = { baseRunId?: string; otherRunId?: string; loading: boolean; error: string };

export const useRunLogStore = create<{
  request: RunLogRequest | null;
  revision: number;
  comparison: Comparison | null;
}>(() => ({ request: null, revision: 0, comparison: null }));

export function openRunLog(request: RunLogRequest) {
  useRunLogStore.setState({ request: { ...request } });
}

export function refreshRunLogs() {
  useRunLogStore.setState((state) => ({ revision: state.revision + 1, request: null }));
}

export async function compareRunLogs(request: CompareRunLogRequest) {
  const pending: Comparison = { loading: true, error: '' };
  useRunLogStore.setState({ comparison: pending });
  try {
    const [base, other] = await Promise.all([
      request.baseRunId ? Promise.resolve(request.baseRunId) : request.baseTestRunId ? logApi.findRunByTestRun(request.baseTestRunId).then((run) => run?.id) : undefined,
      request.otherRunId ? Promise.resolve(request.otherRunId) : request.otherTestRunId ? logApi.findRunByTestRun(request.otherTestRunId).then((run) => run?.id) : undefined,
    ]);
    if (useRunLogStore.getState().comparison !== pending) return;
    useRunLogStore.setState({ comparison: { baseRunId: base, otherRunId: other, loading: false, error: !base || !other ? 'notFound' : '' } });
  } catch (cause) {
    if (useRunLogStore.getState().comparison === pending) useRunLogStore.setState({ comparison: { loading: false, error: String(cause) } });
  }
}
