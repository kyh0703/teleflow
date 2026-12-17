import { logApi, type Run } from './api';

async function earlierRuns(run: Run, before: number, signal?: AbortSignal) {
  const page = await logApi.listRuns({ before, limit: 100 });
  signal?.throwIfAborted();
  const runs = page.runs.filter(item => item.id !== run.id && item.startedAt < before && item.outcome !== 'running');
  return { runs, next: page.next };
}

export async function previousRunOptions(run: Run, before = run.startedAt, signal?: AbortSignal) {
  const first = await earlierRuns(run, before, signal);
  const name = run.scenarioName.trim();
  if (before !== run.startedAt || (!name && !run.scenarioId)) return { ...first, preferred: undefined };
  let fallback: Run | undefined;
  let page = first;
  for (;;) {
    for (const item of page.runs) {
      if (name && item.scenarioName.trim() === name) return { ...first, preferred: item };
      if (run.scenarioId && item.scenarioId === run.scenarioId) fallback ??= item;
    }
    if (!page.next || (!name && fallback)) return { ...first, preferred: fallback };
    page = await earlierRuns(run, page.next, signal);
  }
}

export async function findPreviousRun(run: Run, signal?: AbortSignal): Promise<Run | undefined> {
  return (await previousRunOptions(run, run.startedAt, signal)).preferred;
}
