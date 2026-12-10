import * as binding from '../../../bindings/teleflow/internal/adapters/wails/binding/logbinding';

import type { EventFilter, EventPage, Run, RunFilter, RunPage } from '../../../bindings/teleflow/internal/app/runlog/models';

export type { Event as LogEvent, EventFilter, EventPage, Run, RunFilter, RunPage } from '../../../bindings/teleflow/internal/app/runlog/models';

export const logApi = {
  listRuns: (filter: RunFilter): Promise<RunPage> => binding.ListLogRuns(filter),
  getRun: (id: string): Promise<Run> => binding.GetLogRun(id),
  queryEvents: (id: string, filter: EventFilter): Promise<EventPage> => binding.QueryLogEvents(id, filter),
  getRawMessage: (id: string, sequence: number): Promise<string> => binding.GetLogRawMessage(id, sequence),
  exportRun: (id: string): Promise<string> => binding.ExportLogRun(id),
  setPinned: (id: string, pinned: boolean): Promise<void> => binding.SetLogRunPinned(id, pinned),
  deleteRun: (id: string): Promise<void> => binding.DeleteLogRun(id),
};
