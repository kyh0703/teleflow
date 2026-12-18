import { useEffect } from 'react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { sendMonitorAlert } from '../alerts/monitor-alerts';
import { useExecutionStore } from '../execution/store/execution-store';
import { redactSip } from '../execution/lib/redact-sip';
import { usePhone } from './phone-session';
import { registrationSnapshot } from './registration-health';

const titles = {
  ko: {
    registration: '단말 등록 실패 또는 만료',
    media: 'RTP 수신 중단 또는 디지털 무음',
    failover: '보조 PBX로 전환',
    log: '실행 로그',
    failed: '외부 알림을 보내지 못했습니다. 웹훅 설정을 확인하세요.',
  },
  en: {
    registration: 'Registration failed or expired',
    media: 'RTP reception stopped or digital silence',
    failover: 'Switched to backup PBX',
    log: 'Run log',
    failed: 'External alert failed. Check webhook settings.',
  },
};

export function useOperatorAlerts() {
  const { locale } = useI18n();
  useEffect(() => {
    const text = titles[locale];
    const media = new Set<string>();
    const registration = new Set<string>();
    function notify(
      kind: 'registration' | 'media' | 'failover',
      at: number,
      label: string,
      runId?: string,
      sipCallId?: string,
    ) {
      toast.warning(text[kind], {
        id: `${kind}:${runId}`,
        description: redactSip(label),
        action: runId ? { label: text.log, onClick: () => openRunLog({ runId, sipCallId }) } : undefined,
      });
      void sendMonitorAlert({ kind, runId, at }).catch(() => toast.error(text.failed, { id: 'monitor-delivery' }));
    }
    const offPhone = usePhone.subscribe((state, prev) => {
      if (state.registrars === prev.registrars) return;
      for (const [id, line] of Object.entries(state.registrars)) {
        const last = prev.registrars[id];
        if (line === last) continue;
        const at = line.outage?.switched;
        if (at && at !== last?.outage?.switched) notify('failover', at, id, line.secondary?.logRunId);
        for (const role of ['primary', 'secondary'] as const) {
          const endpoint = line[role];
          if (
            endpoint?.status === 'failed' &&
            last?.[role]?.status !== 'failed' &&
            endpoint.reason.startsWith('REGISTER')
          ) {
            notify('registration', endpoint.timestamp, `${id} · ${role}`, endpoint.logRunId);
          }
        }
      }
    });
    let expiryTimer: number | undefined;
    function checkExpiry() {
      window.clearTimeout(expiryTimer);
      const state = useExecutionStore.getState();
      if (state.status !== 'running' || !state.registerMessages.length) return;
      const now = Date.now();
      let nearest = Infinity;
      for (const row of registrationSnapshot(state.registerMessages, {}, now)) {
        const key = `${row.instanceId}:${row.dn}:${row.endpoint ?? ''}`;
        if (row.status === 'expired' || row.status === 'failed') {
          if (!registration.has(key) && !usePhone.getState().registrars[row.instanceId])
            notify('registration', now, row.label, state.logRunId);
          registration.add(key);
        } else if (row.status === 'registered' || row.status === 'removed') {
          registration.delete(key);
          if (row.status === 'registered' && row.expiresAt) nearest = Math.min(nearest, row.expiresAt);
        }
      }
      if (Number.isFinite(nearest))
        expiryTimer = window.setTimeout(checkExpiry, Math.min(2147483647, nearest - now + 1));
    }
    const off = useExecutionStore.subscribe((state, prev) => {
      if (state.logRunId !== prev.logRunId || state.status !== prev.status) {
        registration.clear();
        media.clear();
      }
      if (state.instanceStates !== prev.instanceStates) {
        for (const [id, instance] of Object.entries(state.instanceStates)) {
          if (
            instance.status === 'failed' &&
            prev.instanceStates[id]?.status !== 'failed' &&
            !usePhone.getState().registrars[id]
          ) {
            notify(
              'registration',
              instance.completedAt ?? Date.now(),
              id,
              state.status === 'running' ? state.logRunId : undefined,
            );
          }
        }
      }
      if (state.status !== prev.status || state.registerMessages !== prev.registerMessages) {
        window.clearTimeout(expiryTimer);
        if (state.status === 'running') expiryTimer = window.setTimeout(checkExpiry, 250);
      }
      if (state.status !== 'running' || state.rtpTraffic === prev.rtpTraffic) return;
      for (const key in state.rtpTraffic) {
        const t = state.rtpTraffic[key];
        if (t === prev.rtpTraffic[key]) continue;
        const alert =
          !t.final &&
          t.warnRtp !== false &&
          t.rxEnabled &&
          t.rxActive &&
          t.media?.rxEnabled !== false &&
          (t.timestamp - t.rxSince >= 3000 || (t.media?.silentMs ?? 0) >= 3000);
        if (!alert) media.delete(key);
        else if (!media.has(key)) {
          media.add(key);
          notify('media', t.timestamp, t.instanceLabel || t.instanceId, state.logRunId, t.sipCallId);
        }
      }
    });
    return () => {
      window.clearTimeout(expiryTimer);
      off();
      offPhone();
    };
  }, [locale]);
}
