import { Activity, ListChecks, Logs, Play, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { formatRegisterProfileError } from '@/features/register-profiles/api';
import { usePersistFlowSession } from '../hooks/use-persist-flow-session';
import { useVerifySuiteEndpoints } from './scenario-suite-actions';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { approveSuiteItems, suiteRunPending, useSuiteRunStore } from '../store/suite-run-store';
import { SuiteResults } from './suite-results';

export function SuiteMonitor({ onBack }: { onBack: () => void }) {
  const { messages } = useI18n();
  const copy = messages.scenarioTree.suite;
  const run = useSuiteRunStore((state) => state.run);
  const error = useSuiteRunStore((state) => state.error);
  const stopRun = useSuiteRunStore((state) => state.stop);
  const startRun = useSuiteRunStore((state) => state.start);
  const persistFlowSession = usePersistFlowSession();
  const verifySuiteEndpoints = useVerifySuiteEndpoints();
  const logRunId = useExecutionStore((state) => state.logRunId);
  const running = suiteRunPending(run);
  const active = run?.phase === 'running' || run?.phase === 'stopping';
  if (!run) return null;

  return (
    <section aria-label={copy.title} className="operator-surface @container/monitor flex h-full min-h-0 flex-col text-[13px] leading-5 text-foreground tabular-nums">
      <header className="operator-bar shrink-0">
        <div className="mx-auto flex w-full max-w-[1360px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 @min-[45rem]/monitor:px-5">
          <div className="flex min-w-0 items-start gap-2">
            <Button type="button" size="icon-sm" variant="ghost" aria-label={messages.monitor.back} title={messages.monitor.back} onClick={onBack}>
              <ListChecks aria-hidden />
            </Button>
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
                <Activity aria-hidden className="size-4 text-[var(--accent-text)]" />{copy.title}
              </h1>
              <span role="status" className={cn('mt-0.5 inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium',
                running ? 'bg-accent text-[var(--accent-text)]' : 'bg-muted text-muted-foreground')}>
                {copy.phase[run.phase]}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {logRunId && (
              <Button type="button" size="sm" variant="outline" onClick={() => openRunLog({ runId: logRunId })}>
                <Logs aria-hidden="true" />{messages.monitor.logs}
              </Button>
            )}
            {active && (
              <Button type="button" size="sm" variant="destructive" disabled={run.phase === 'stopping'} onClick={() => void stopRun()}>
                <Square aria-hidden="true" />{copy.stop}
              </Button>
            )}
            {!running && run.items.length > 0 && (
              <Button type="button" size="sm" onClick={() => void startRun({
                savedSuiteId: run.savedSuiteId,
                scenarios: run.scenarios,
                prepare: async () => {
                  if (!(await persistFlowSession())) throw new Error(copy.saveFailed);
                  return approveSuiteItems(run.items, await verifySuiteEndpoints(run.scenarios));
                },
              })}>
                <Play aria-hidden="true" />{copy.runAgain}
              </Button>
            )}
          </div>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-[1360px] grid-cols-1 gap-3 p-3 pb-6 @min-[45rem]/monitor:px-5 @min-[45rem]/monitor:pt-4">
          <p className="text-xs text-muted-foreground">{formatMessage(copy.enabledCount, { enabled: run.scenarios.length, total: run.scenarios.length })}</p>
          {error && <p role="alert" className="text-sm text-destructive">{formatMessage(copy.runFailed, { error: formatRegisterProfileError(error, messages.registerProfiles.errors) })}</p>}
          {run.stopError && <p role="alert" className="text-sm text-destructive">{formatMessage(copy.stopFailed, { error: run.stopError })}</p>}
          {run.comparisonFailed && <p role="status" className="text-sm text-muted-foreground">{copy.storeComparisonFailed}</p>}
          <div className="operator-panel min-w-0 overflow-hidden">
            <SuiteResults selection={run.scenarios} steps={run.steps} onOpenLogs={(runId) => openRunLog({ runId })} />
          </div>
        </div>
      </div>
    </section>
  );
}
