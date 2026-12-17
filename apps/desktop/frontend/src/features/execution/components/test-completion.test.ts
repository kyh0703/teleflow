import { afterEach, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { Outcome } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { useRunLogStore } from '@/features/logs/store/run-log-store';
import { notifyCompletion, useCompletionSound } from './test-completion';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  useRunLogStore.setState({ request: null });
});

it('warns about failed calls even when the overall checks pass, and opens the failed call', () => {
  const outcome = Outcome.createFrom({ logRunId: 'run1', result: { passed: true, execution: 'completed', metrics: { pools: [
    { planned: 100, started: 100, failed: 4, timedOut: 1, lastFailedCallId: 'busy' }, { planned: 25, started: 25, failed: 1 },
    { started: 119, succeeded: 119, loadMeasured: false },
  ] } } });
  notifyCompletion(outcome, 'lab', 'ko');
  expect(toast.warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('6건'), expect.objectContaining({description: expect.stringContaining('125')}));
  expect(toast.success).not.toHaveBeenCalled();
  const action = vi.mocked(toast.warning).mock.calls[0][1]?.action;
  if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('missing log link');
  action.onClick({} as Parameters<typeof action.onClick>[0]);
  expect(useRunLogStore.getState().request).toEqual({ runId: 'run1', sipCallId: 'busy' });
});

it('explains a one-way media failure even if all SIP exchanges succeeded', () => {
  const outcome = Outcome.createFrom({ result: { passed: false, execution: 'completed', metrics: { pools: [
    { planned: 1, started: 1, succeeded: 1, oneWay: 1 },
  ] } } });
  notifyCompletion(outcome, 'lab', 'ko');
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('단방향 RTP 1건'), expect.anything());
});

it('keeps the toast when muted and does not ring for a manual stop', () => {
  const audio = vi.fn();
  vi.stubGlobal('AudioContext', audio);
  useCompletionSound.persist.setOptions({ storage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() } });
  useCompletionSound.setState({ enabled: false });
  notifyCompletion(Outcome.createFrom({result: { passed: true, execution: 'completed' }}), 'lab', 'en');
  expect(toast.success).toHaveBeenCalledOnce();
  useCompletionSound.setState({ enabled: true });
  notifyCompletion(Outcome.createFrom({result: { passed: false, execution: 'stopped' }}), 'lab', 'en');
  expect(toast.info).toHaveBeenCalledOnce();
  expect(audio).not.toHaveBeenCalled();
});

it('keeps failed checks visible when audio output is unavailable', () => {
  vi.stubGlobal('AudioContext', undefined);
  notifyCompletion(Outcome.createFrom({result: { passed: false, execution: 'completed' }}), 'lab', 'en');
  expect(toast.error).toHaveBeenCalledOnce();
  expect(toast.success).not.toHaveBeenCalled();
});
