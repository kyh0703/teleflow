import * as binding from '../../../bindings/teleflow/internal/adapters/wails/binding/logbinding';
import * as appBinding from '../../../bindings/teleflow/apps/app/desktop/app';

import type { CallComparison, CallRTPPoint, CallSearch, CallHitPage, CompareFilter, Series, CallFilter, CallPage, EventFilter, EventPage, Retention, Run, RunDetail, RunFilter, RunPage, Storage } from '../../../bindings/teleflow/internal/app/runlog/models';

export type { CallComparison, CallPair, CallRTPPoint, CallSearch, CallHit, CallHitPage, CompareFilter, Series, PoolPoint, RTPPoint, Call, CallFilter, CallPage, Event as LogEvent, EventFilter, EventPage, Retention, Run, RunDetail, RunFilter, RunPage, Storage } from '../../../bindings/teleflow/internal/app/runlog/models';

export type { Recording } from '../../../bindings/teleflow/internal/app/runlog/models';

export const logApi = {
  getSeries: (runId: string): Promise<Series> => binding.GetLogSeries(runId),
  getCallRTP: (runId: string, callId: string): Promise<CallRTPPoint[]> => binding.GetLogCallRTP(runId, callId),
  searchCalls: (search: CallSearch): Promise<CallHitPage> => binding.SearchLogCalls(search),
  compareCalls: (baseRunId: string, otherRunId: string, filter: CompareFilter): Promise<CallComparison> => binding.CompareLogCalls(baseRunId, otherRunId, filter),
  listRuns: (filter: RunFilter): Promise<RunPage> => binding.ListLogRuns(filter),
  listCalls: (id: string, filter: CallFilter): Promise<CallPage> => binding.ListLogCalls(id, filter),
  getStorage: (): Promise<Storage> => binding.GetLogStorage(),
  getLogDirectory: (): Promise<string> => appBinding.GetLogDirectory(),
  setLogDirectory: (directory: string): Promise<string> => appBinding.SetLogDirectory(directory),
  setRetention: (retention: Retention): Promise<Storage> => binding.SetLogRetention(retention),
  clearAll: (): Promise<void> => binding.ClearLogs(),
  findRunByTestRun: async (testRunId: number): Promise<Run | null> => (await binding.ListLogRuns({ testRunId, limit: 1 })).runs[0] ?? null,
  getRun: (id: string): Promise<RunDetail> => binding.GetLogRun(id),
  queryEvents: (id: string, filter: EventFilter): Promise<EventPage> => binding.QueryLogEvents(id, filter),
  getRawMessage: (id: string, sequence: number): Promise<string> => binding.GetLogRawMessage(id, sequence),
  exportRun: (id: string): Promise<string> => binding.ExportLogRun(id),
  exportIncident: (runId: string, recordingIds: string[], choosePcap: boolean, locale: string): Promise<string> =>
    binding.ExportIncidentBundle(runId, recordingIds, choosePcap, locale),
  setPinned: (id: string, pinned: boolean): Promise<void> => binding.SetLogRunPinned(id, pinned),
  deleteRun: (id: string): Promise<void> => binding.DeleteLogRun(id),
  deleteRecording: (runId: string, id: string): Promise<void> => binding.DeleteLogRecording(runId, id),
  saveRecording: (url: string, channel: 'stereo' | 'rx' | 'tx'): Promise<void> => binding.SaveRecording(url, channel),
  saveDiagnostics: (report: string): Promise<void> => binding.SaveDiagnostics(report),
};
