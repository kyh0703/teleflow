import * as binding from '../../../bindings/teleflow/internal/adapters/wails/binding/capturebinding';
import type { Config, Snapshot } from '../../../bindings/teleflow/internal/app/livecapture/models';

export type { Config, Diagnostic, Message, Snapshot, Stream } from '../../../bindings/teleflow/internal/app/livecapture/models';

export const captureApi = {
  start: (config: Config): Promise<Snapshot> => binding.StartCapture(config),
  snapshot: (): Promise<Snapshot> => binding.CaptureSnapshot(),
  stop: (id: string): Promise<Snapshot> => binding.StopCapture(id),
};
