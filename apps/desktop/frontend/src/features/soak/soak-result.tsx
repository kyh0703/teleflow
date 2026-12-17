import { useMemo } from 'react';
import { Activity, AlarmClock, AudioLines, CircleAlert, FileText, Network, Square, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { Progress } from '@/components/ui/progress';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { SoakStatus } from '../../../bindings/teleflow/internal/app/execution/models';

const states: Record<string, [string, string]> = {
  idle: ['Idle', '대기'],
  starting: ['Connecting', '연결 중'],
  running: ['Running', '진행 중'],
  stopping: ['Stopping', '중지 중'],
  stopped: ['Stopped', '중지됨'],
  completed: ['Completed', '완료'],
  failed: ['Failed', '실패'],
};

const alerts: Record<string, [string, string]> = {
  'peer-bye': ['Peer hung up early', '상대방이 먼저 통화를 종료했습니다.'],
  expired: ['Session timer expired', '통화 세션이 만료되었습니다.'],
  'rtp-gap': ['No incoming RTP for at least 3 seconds', '3초 이상 RTP를 받지 못했습니다.'],
  'no-timer': ['No session timer negotiated. No automatic SIP refresh.', '세션 타이머가 협상되지 않아 SIP 세션을 자동으로 갱신하지 않습니다.'],
  sip: ['SIP failure', 'SIP 응답 오류'],
  failed: ['Test failed', '시험 실패'],
};

const metricSection = 'grid gap-3 border-t px-4 py-3 @min-[68rem]/result:grid-cols-[4rem_minmax(0,1fr)]';
const metricGrid = 'grid grid-cols-[repeat(auto-fit,minmax(min(9.5rem,100%),1fr))] gap-y-3';

function duration(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':');
}

export function isActive(status?: SoakStatus) {
  return status?.state === 'starting' || status?.state === 'running' || status?.state === 'stopping';
}

function RunState({ state }: { state: string }) {
  const { locale } = useI18n();
  return (
    <span role="status" data-testid="soak-status" data-state={state}
      className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground data-[state=starting]:text-[var(--accent-text)] data-[state=running]:bg-accent data-[state=running]:text-[var(--accent-text)] data-[state=stopping]:text-[var(--flow-event-ink)] data-[state=completed]:bg-[var(--flow-success-bg)] data-[state=completed]:text-[var(--flow-success-text)] data-[state=failed]:bg-[var(--flow-failure-bg)] data-[state=failed]:text-destructive">
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {states[state]?.[locale === 'ko' ? 1 : 0] ?? state}
    </span>
  );
}

export function SoakPreview({ durationSeconds, endpoint, route, mode }: {
  durationSeconds: number | null;
  endpoint: string;
  route: string;
  mode: string;
}) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const local = mode === 'loopback';
  const registration = mode === 'registration';
  const measures = local
    ? ko ? 'RTP 송수신, 의도적으로 버린 패킷, 수신 손실과 지터' : 'RTP TX / RX, injected drops, observed loss and jitter'
    : registration
      ? ko ? 'REGISTER 성공 횟수, 최근 등록 시각, SIP 실패 응답' : 'REGISTER 2xx, last registration time and SIP failures'
      : ko ? '등록 성공, 세션 갱신, RTP 송수신, 손실과 지터' : 'Registrations, session refreshes, RTP TX / RX, loss and jitter';
  return (
    <section className="operator-panel @container/plan overflow-hidden bg-card/90" aria-label={ko ? '시험 계획' : 'Test plan'}>
      <header className="operator-bar flex min-h-[49px] items-center justify-between gap-2 px-4 py-2">
        <h2 className="operator-section-title flex items-center gap-2">
          <Timer aria-hidden className="size-4 text-[var(--accent-text)]" />
          {ko ? '시험 계획' : 'Test plan'}
        </h2>
        <RunState state="idle" />
      </header>
      <dl className="grid gap-4 p-4 @min-[31rem]/plan:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <dt className="text-xs text-muted-foreground">{ko ? '유지 시간' : 'Hold duration'}</dt>
          <dd className="mt-1 font-mono text-[1.75rem] leading-8 font-semibold tracking-tight">{durationSeconds == null ? '—' : duration(durationSeconds)}</dd>
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere] @min-[31rem]/plan:border-l @min-[31rem]/plan:pl-4">
          <dt className="text-xs text-muted-foreground">{local ? ko ? '로컬 경로' : 'Local path' : ko ? '시험 대상' : 'Test target'}</dt>
          <dd className="mt-1 font-mono text-sm font-semibold">{route}</dd>
          <dd className="mt-0.5 text-xs text-muted-foreground">{endpoint || '—'}</dd>
        </div>
        <div className="col-span-full border-t pt-3">
          <dt className="text-xs text-muted-foreground">{ko ? '확인 항목' : 'Measurements'}</dt>
          <dd className="mt-1 leading-5">{measures}</dd>
        </div>
      </dl>
      <div className="flex items-start gap-2.5 border-t bg-muted/40 px-4 py-3 text-xs leading-5 text-muted-foreground">
        <AlarmClock aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--accent-text)]" />
        <div>
          <p className="font-medium text-foreground">{registration
            ? ko ? '등록이 완료되면 측정을 시작합니다.' : 'Timing starts after registration.'
            : ko ? '통화가 연결되면 측정을 시작합니다.' : 'Timing starts when the call connects.'}</p>
          <p>{ko ? '다른 화면으로 이동해도 시험은 계속됩니다. 앱을 열어 두고 절전 모드를 해제하세요.' : 'You can leave this page. Keep the app open and the computer awake.'}</p>
        </div>
      </div>
    </section>
  );
}

function Metric({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="min-w-0 border-l px-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]', warn && 'text-destructive')}>{value}</dd>
    </div>
  );
}

export function SoakResult({ status, stopping, onStop }: {
  status: SoakStatus;
  stopping: boolean;
  onStop: (runId: string) => void;
}) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const local = status.mode === 'loopback';
  const registration = status.mode === 'registration';
  const active = isActive(status);
  const clock = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium', hour12: false }), [locale]);
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const at = (ms: number) => ms ? clock.format(ms) : '—';
  const elapsed = duration(status.elapsedSeconds);
  const total = duration(status.durationSeconds);
  const route = local ? '100 → 200' : registration ? status.extension : `${status.extension} → ${status.target}`;
  return (
    <section className="operator-panel @container/result overflow-hidden bg-card/90 tabular-nums" aria-label={ko ? '시험 결과' : 'Test results'}>
      <header className="operator-bar flex min-h-[49px] flex-wrap items-center gap-2 px-4 py-2">
        <h2 className="operator-section-title flex items-center gap-2">
          <Activity className="size-4 text-[var(--accent-text)]" aria-hidden />
          {active ? ko ? '실시간 진행 상황' : 'Live run' : ko ? '최근 시험' : 'Latest run'}
        </h2>
        <RunState state={status.state} />
        <div className="ml-auto flex flex-wrap gap-2">
          {status.logRunId && <Button type="button" size="sm" variant="outline" onClick={() => openRunLog({ runId: status.logRunId })}>
            <FileText aria-hidden />{ko ? '실행 로그' : 'Run log'}
          </Button>}
          {active && <Button type="button" size="sm" variant="destructive" data-testid="soak-stop" disabled={stopping || status.state === 'stopping'} onClick={() => onStop(status.runId)}>
            <Square aria-hidden />{ko ? '시험 중지' : 'Stop test'}
          </Button>}
        </div>
      </header>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b bg-muted/40 px-4 py-2 [overflow-wrap:anywhere]">
        <span className="font-mono text-xs font-semibold text-[var(--accent-text)]">{local ? 'RTP' : registration ? 'REGISTER' : 'INVITE'}</span>
        <strong className="font-mono font-semibold">{redactSip(route)}</strong>
        <span className="text-xs text-muted-foreground">{local ? '127.0.0.1' : redactSip(status.host)}</span>
        {local && <span className="text-xs text-muted-foreground">
          {status.delayMs} ms + 0–{status.addedJitterMs} ms · {status.lossPercent}% {ko ? '손실' : 'loss'}
        </span>}
      </div>
      <div className="space-y-2.5 px-4 py-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <strong className="font-mono text-[1.75rem] leading-8 font-semibold tracking-tight">{elapsed}</strong>
          <span className="font-mono text-sm text-muted-foreground">/ {total}</span>
          {active && <span className="ml-auto text-xs text-muted-foreground">
            <span className="font-mono">{duration(Math.max(0, status.durationSeconds - status.elapsedSeconds))}</span> {ko ? '남음' : 'remaining'}
          </span>}
        </div>
        <Progress aria-label={ko ? '유지 시간' : 'Hold duration'} aria-valuetext={`${elapsed} / ${total}`}
          className="h-1.5 bg-secondary" value={status.elapsedSeconds} max={status.durationSeconds}
          indicatorClassName={status.state === 'failed' ? 'bg-destructive' : status.state === 'completed' ? 'bg-[var(--flow-success)]' : undefined} />
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {status.startedAt > 0 && <span>{ko ? '시험 시작' : 'Started'} · {at(status.startedAt)}</span>}
          <span>{ko ? '측정 시작' : 'Timing started'} · {at(status.holdingAt)}</span>
          {status.finishedAt > 0 && <span>{ko ? '종료' : 'Finished'} · {at(status.finishedAt)}</span>}
        </div>
        {status.error && <p role="alert" className="rounded-md bg-[var(--flow-failure-bg)] px-3 py-2 text-destructive [overflow-wrap:anywhere]">{redactSip(status.error)}</p>}
      </div>
      <section className={cn('border-t px-4 py-2.5', status.alertCount > 0 && 'bg-[var(--flow-event)]/20')}>
        <h3 className={cn('flex flex-wrap items-center gap-1.5 text-xs font-semibold', status.alertCount ? 'text-[var(--flow-event-ink)]' : 'text-muted-foreground')}>
          <CircleAlert className="size-3.5" aria-hidden />{ko ? '알림' : 'Alerts'} · {number.format(status.alertCount)}
          {status.alertCount > 8 && <span className="ml-auto text-xs font-normal text-muted-foreground">{ko ? '최근 8건' : 'Last 8 events'}</span>}
        </h3>
        <ul aria-live="polite" aria-label={ko ? '알림' : 'Alerts'} tabIndex={status.alertCount ? 0 : undefined}
          className="max-h-40 divide-y overflow-y-auto rounded-sm text-xs focus-visible:outline-2 focus-visible:outline-ring">
          {status.alerts?.map((alert, index) => <li key={`${alert.at}-${index}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5">
            <time className="text-muted-foreground">{at(alert.at)}</time>
            <span>{alerts[alert.kind]?.[ko ? 1 : 0] ?? alert.kind}{alert.code ? ` · ${alert.code}` : ''}</span>
          </li>)}
        </ul>
      </section>
      <section className={metricSection}>
        <h3 className="flex items-center gap-2 font-semibold"><Network className="size-4 text-muted-foreground" aria-hidden />SIP</h3>
        <dl className={metricGrid}>
          {!local && <>
            <Metric label="REGISTER 2xx" value={number.format(status.registerOk)} />
            <Metric label={ko ? '최근 등록' : 'Last registration'} value={at(status.lastRegisterAt)} />
          </>}
          <Metric label={ko ? 'SIP 실패 응답' : 'SIP failures'} value={number.format(status.sipFailures)} warn={status.sipFailures > 0} />
          {!registration && <>
            <Metric label="Session-Expires" value={status.sessionExpires ? `${number.format(status.sessionExpires)} s` : '—'} />
            <Metric label={ko ? '세션 갱신' : 'Session refreshes'} value={number.format(status.sessionRefreshes)} />
            <Metric label={ko ? '최근 세션 갱신' : 'Last refresh'} value={at(status.lastRefreshAt)} />
          </>}
        </dl>
      </section>
      {!registration && <section className={metricSection}>
        <h3 className="flex items-center gap-2 font-semibold"><AudioLines className="size-4 text-muted-foreground" aria-hidden />RTP</h3>
        <dl className={metricGrid}>
          <Metric label="RTP TX / RX" value={`${number.format(status.sent)} / ${number.format(status.received)}`} />
          <Metric label={ko ? '관측한 RTP 손실' : 'Observed RTP loss'} value={status.received ? number.format(status.lost) : '—'} />
          <Metric label={ko ? '수신 지터' : 'Received jitter'} value={status.jitterMs == null ? '—' : `${status.jitterMs.toFixed(1)} ms`} />
          {local && <Metric label={ko ? '의도적으로 버린 패킷' : 'Injected drops'} value={number.format(status.dropped)} />}
        </dl>
      </section>}
      <Disclosure className="border-t px-4 text-xs text-muted-foreground" triggerClassName="py-2.5 font-medium"
        title={status.callId ? 'Run ID · Call-ID' : 'Run ID'}>
        <p className="break-all pb-3 font-mono leading-5">Run ID · {redactSip(status.runId)}{status.callId && <><br />Call-ID · {redactSip(status.callId)}</>}</p>
      </Disclosure>
    </section>
  );
}
