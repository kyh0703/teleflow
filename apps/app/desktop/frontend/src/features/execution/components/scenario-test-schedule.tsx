import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { CircleAlert, Timer, TimerOff, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatRegisterProfileError } from '@/features/register-profiles/api';
import { useCurrentFlowScenario } from '@/features/scenario/hooks/use-current-flow-scenario';
import { usePersistFlowSession } from '@/features/scenario/hooks/use-persist-flow-session';
import { useScenarioStore } from '@/features/scenario/store/scenario-store';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import {
  parseExpectationLines, startSchedule, stopSchedule, testWorkKey, useApproveSchedule, useTestSchedule, type ScheduleLoadProfile, type ScheduleScope,
} from '../hooks/use-test-schedule';

interface Props extends ScheduleScope {
  canRun: boolean;
  loadProfile: ScheduleLoadProfile;
  input: string;
  gate: string;
  prepare: () => Promise<string | undefined>;
}

const labels = {
  en: {
    interval: 'Interval (minutes)', start: 'Start schedule', stop: 'Stop schedule', next: 'Every {minutes} min · Next run',
    hint: 'Saves this scenario and repeats live SIP tests across screens until you stop or quit the app. Editing the scenario, PBX settings or checks stops the schedule.',
    range: 'Enter a whole number from 1 to 1440.', busy: 'Busy intervals are skipped.',
    failed: 'Scheduled test failed', notStarted: 'Test could not start. Schedule stopped.',
    changed: 'Settings changed. Schedule stopped.', deliveryError: 'Alert delivery failed.',
    workspace: 'Open test workspace', review: 'View failed run', dismiss: 'Dismiss notification',
    navigationError: 'Could not open the test workspace.',
  },
  ko: {
    interval: '실행 간격(분)', start: '반복 실행 시작', stop: '반복 실행 중지', next: '{minutes}분마다 · 다음 실행',
    hint: '시나리오를 저장하고 다른 화면에서도 실제 SIP 테스트를 반복합니다. 직접 중지하거나 앱을 종료하면 끝납니다. 시나리오, PBX 설정, 검사 조건이나 기준값을 바꿔도 중지합니다.',
    range: '1부터 1440까지 정수로 입력하세요.', busy: '다른 테스트가 실행 중이면 건너뜁니다.',
    failed: '반복 테스트 실패', notStarted: '테스트를 시작할 수 없어 반복 실행을 중지했습니다.',
    changed: '설정이 바뀌어 반복 실행을 중지했습니다.', deliveryError: '알림을 전송하지 못했습니다.',
    workspace: '테스트 화면 열기', review: '실패 내역 보기', dismiss: '알림 닫기',
    navigationError: '테스트 화면을 열지 못했습니다.',
  },
};

export function ScenarioTestSchedule({ scenarioId, scenarioName, canRun, loadProfile, input, gate, prepare }: Props) {
  const { locale } = useI18n();
  const copy = labels[locale];
  const hintId = useId();
  const [interval, setIntervalInput] = useState('5');
  const minutes = Number(interval);
  const valid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;
  const { mutate, reset, isPending } = useApproveSchedule(scenarioId, prepare);
  useLayoutEffect(() => {
    window.addEventListener('pagehide', reset);
    return () => {
      window.removeEventListener('pagehide', reset);
      reset();
    };
  }, [scenarioId, scenarioName, input, gate, minutes, reset]);

  function start() {
    if (!valid || !canRun || queryClient.isMutating({ mutationKey: testWorkKey })) return;
    const fail = () => stopSchedule({ scenarioId, scenarioName }, 'notStarted');
    mutate(undefined, {
      onError: fail,
      onSuccess: approved => {
        if (!approved) return fail();
        startSchedule({
          scenarioId, scenarioName, loadProfile, input, checks: parseExpectationLines(input),
          gate: gate.trim(), minutes, ...approved,
        });
      },
    });
  }

  return <div className="flex flex-wrap items-center gap-2 text-xs">
    <label className="flex items-center gap-2 font-medium">
      {copy.interval}
      <Input type="number" min={1} max={1440} step={1} value={interval} aria-invalid={!valid} aria-describedby={hintId}
        disabled={isPending} onChange={(event) => setIntervalInput(event.target.value)}
        className="h-8 w-20 bg-background px-2 text-xs tabular-nums md:text-xs" />
    </label>
    <Button type="button" size="sm" variant="outline" disabled={!valid || !canRun || isPending} aria-describedby={hintId} onClick={start}>
      <Timer aria-hidden="true" /> {copy.start}
    </Button>
    <span id={hintId} className={valid ? 'min-w-44 flex-1 text-muted-foreground' : 'text-destructive'}>{valid ? copy.hint : copy.range}</span>
  </div>;
}

export function GlobalScheduleBar() {
  const visible = useTestSchedule(state => Boolean(state.active || state.notice));
  return visible ? <ScheduleStatus /> : null;
}

function ScheduleStatus() {
  const { locale, messages } = useI18n();
  const copy = labels[locale];
  const clock = useMemo(() => new Intl.DateTimeFormat(locale, {
    weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }), [locale]);
  const { active, notice, nextAt } = useTestSchedule();
  const persist = usePersistFlowSession();
  const navigate = useNavigate();
  const { scenarioId } = useCurrentFlowScenario();
  const [navigationError, setNavigationError] = useState(false);
  const noticeMessage = notice?.kind === 'changed' && notice.registerError
    ? formatRegisterProfileError(notice.registerError, messages.registerProfiles.errors)
    : notice ? copy[notice.kind] : '';
  const generation = useRef(0);
  useLayoutEffect(() => () => { generation.current++; }, [scenarioId]);

  async function open(scope: ScheduleScope, review = false) {
    const request = ++generation.current;
    setNavigationError(false);
    try {
      if (!await persist() || request !== generation.current) return;
      const session = useScenarioStore.getState();
      if (scenarioId && (session.dirtyByScenarioId[scenarioId] || session.saveStatusByScenarioId[scenarioId] === 'saving')) return;
      const failed = review && notice?.kind === 'failed' ? notice : undefined;
      await navigate({
        to: '/flow/$id', params: { id: scope.scenarioId },
        search: { name: scope.scenarioName, testWorkspace: Date.now(), ...(failed?.testRunId ? { testRun: failed.testRunId } : {}) },
      });
      if (failed && useTestSchedule.getState().notice === failed) useTestSchedule.setState({ review: failed, notice: undefined });
    } catch {
      if (request === generation.current) setNavigationError(true);
    }
  }

  return <div className="shrink-0 space-y-1 border-b border-border bg-card px-4 py-1.5 text-xs">
    {active && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div role="status" className="flex min-w-0 flex-wrap items-center gap-2 font-medium">
        <Timer aria-hidden="true" className="size-4 text-[var(--accent-text)]" />
        <span className="max-w-56 truncate" title={active.scenarioName}>{active.scenarioName}</span>
        <span>{formatMessage(copy.next, { minutes: active.minutes })} <time className="tabular-nums" dateTime={new Date(nextAt).toISOString()}>{clock.format(nextAt)}</time></span>
      </div>
      <span className="mr-auto text-muted-foreground">{copy.busy}</span>
      <Button type="button" size="xs" variant="link" onClick={() => void open(active)}>{copy.workspace}</Button>
      <Button type="button" size="xs" variant="outline" onClick={() => stopSchedule(active)}>
        <TimerOff aria-hidden="true" /> {copy.stop}
      </Button>
    </div>}
    {notice && <div role="alert" className="flex flex-wrap items-center gap-2 font-medium text-destructive">
      <CircleAlert className="size-4" aria-hidden="true" />
      <span className="max-w-56 truncate" title={notice.scenarioName}>{notice.scenarioName}</span>
      {noticeMessage} {notice.kind === 'failed' && notice.testRunId ? `#${notice.testRunId}` : ''} · {clock.format(notice.at)}
      {notice.kind === 'failed' && notice.deliveryError && <span>{copy.deliveryError}</span>}
      <Button type="button" size="xs" variant="link" onClick={() => void open(notice, true)}>{notice.kind === 'failed' ? copy.review : copy.workspace}</Button>
      <Button type="button" size="icon-xs" variant="ghost" aria-label={copy.dismiss} onClick={() => useTestSchedule.setState({ notice: undefined })}>
        <X aria-hidden="true" />
      </Button>
    </div>}
    {navigationError && <span role="alert" className="text-destructive">{copy.navigationError}</span>}
  </div>;
}
