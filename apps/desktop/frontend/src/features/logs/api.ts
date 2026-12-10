import * as binding from '../../../bindings/teleflow/internal/adapters/wails/binding/logbinding';

import type { CallFilter, CallPage, EventFilter, EventPage, Retention, Run, RunFilter, RunPage, Storage } from '../../../bindings/teleflow/internal/app/runlog/models';

export type { Call, CallFilter, CallPage, Event as LogEvent, EventFilter, EventPage, Retention, Run, RunFilter, RunPage, Storage } from '../../../bindings/teleflow/internal/app/runlog/models';

export const logApi = {
  listRuns: (filter: RunFilter): Promise<RunPage> => binding.ListLogRuns(filter),
  listCalls: (id: string, filter: CallFilter): Promise<CallPage> => binding.ListLogCalls(id, filter),
  getStorage: (): Promise<Storage> => binding.GetLogStorage(),
  setRetention: (retention: Retention): Promise<Storage> => binding.SetLogRetention(retention),
  clearAll: (): Promise<void> => binding.ClearLogs(),
  findRunByTestRun: async (testRunId: number): Promise<Run | null> => (await binding.ListLogRuns({ testRunId, limit: 1 })).runs[0] ?? null,
  getRun: (id: string): Promise<Run> => binding.GetLogRun(id),
  queryEvents: (id: string, filter: EventFilter): Promise<EventPage> => binding.QueryLogEvents(id, filter),
  getRawMessage: (id: string, sequence: number): Promise<string> => binding.GetLogRawMessage(id, sequence),
  exportRun: (id: string): Promise<string> => binding.ExportLogRun(id),
  setPinned: (id: string, pinned: boolean): Promise<void> => binding.SetLogRunPinned(id, pinned),
  deleteRun: (id: string): Promise<void> => binding.DeleteLogRun(id),
};
