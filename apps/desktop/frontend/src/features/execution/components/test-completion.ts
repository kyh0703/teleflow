import { toast } from 'sonner';
import type { AppLocale } from '@/lib/i18n/types';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { createPersistStore } from '@/lib/store';
import type { Outcome } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';
import { redactSip } from '../lib/redact-sip';

export const useCompletionSound = createPersistStore<{ enabled: boolean }>(
  () => ({ enabled: true }),
  { name: 'teleflow:test-completion-sound' },
);

async function chime(success: boolean) {
  if (!window.AudioContext) return;
  const audio = new AudioContext();
  try {
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime;
    tone.frequency.setValueAtTime(success ? 880 : 660, start);
    tone.frequency.setValueAtTime(success ? 1320 : 440, start + 0.12);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.055, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
    tone.connect(gain).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.43);
    const { promise, resolve } = Promise.withResolvers<void>();
    const timeout = window.setTimeout(resolve, 1500);
    tone.onended = () => resolve();
    await promise;
    window.clearTimeout(timeout);
  } finally {
    await audio.close();
  }
}

export function poolFailures(result: Outcome['result']) {
  return result.metrics?.pools?.reduce((total, pool) => total + pool.failed + pool.timedOut, 0) ?? 0;
}

export function notifyCompletion(outcome: Outcome, name: string, locale: AppLocale) {
  const { result, logRunId } = outcome;
  const ko = locale === 'ko';
  const stopped = result.execution === 'stopped';
  const failures = poolFailures(result);
  const pools = result.metrics?.pools ?? [];
  const started = pools.reduce((total, pool) => total + (pool.planned || pool.loadMeasured ? pool.started : 0), 0);
  const oneWay = pools.reduce((total, pool) => total + pool.oneWay, 0);
  const callId = pools.find(pool => pool.lastFailedCallId)?.lastFailedCallId;
  const type = stopped ? 'info' : !result.passed ? 'error' : failures || outcome.historyError ? 'warning' : 'success';
  const title = stopped ? (ko ? 'SIP 시험 중지' : 'SIP test stopped')
    : result.passed ? (ko ? 'SIP 시험 기준 통과' : 'SIP checks passed') : (ko ? 'SIP 시험 실패' : 'SIP test failed');
  const detail = (failures ? (ko ? ` · 통화 실패 ${failures}건` : ` · ${failures} failed calls`) : '')
    + (oneWay ? (ko ? ` · 단방향 RTP ${oneWay}건` : ` · ${oneWay} one-way RTP`) : '');
  const attempts = started ? (ko ? ` · 총 ${started}건 시도` : ` · ${started} attempts`) : '';
  const unsaved = outcome.historyError ? (ko ? ' · 이력 저장 실패' : ' · History not saved') : '';
  toast[type](title + detail, {
    description: redactSip(name) + attempts + unsaved,
    duration: type === 'warning' || type === 'error' ? 8000 : 4500,
    action: logRunId ? { label: ko ? '실행 로그' : 'Run log', onClick: () => openRunLog({ runId: logRunId, sipCallId: callId }) } : undefined,
  });
  if (!stopped && useCompletionSound.getState().enabled) {
    void chime(type === 'success').catch(error => console.warn('Test notification sound unavailable', error));
  }
}
