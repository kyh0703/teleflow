import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { SettingsLink } from '@/features/settings/components/settings-link';
import { ArrowRight, Check, CircleAlert, Loader2, Play, Square, X } from 'lucide-react';
import alice from '@/assets/call/alice.png';
import bob from '@/assets/call/bob.png';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogSurface, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { RunScenarioTestSuite, SaveScenarioTestReport, StopScenarioTestSuite } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import type { Outcome } from '../../../../bindings/teleflow/internal/app/execution/testhistory/models';

interface FirstCallGuideProps {
  scenario: { id: string; name: string };
  rules: string;
  featured: boolean;
  outlined?: boolean;
  busy: boolean;
  onFinished?: () => void;
}

type GuideState =
  | { phase: 'ready' | 'error' | 'stopped' }
  | { phase: 'running' | 'stopping'; suiteId: string; stopFailed?: boolean }
  | { phase: 'result'; outcome: Outcome };

function LocalCallBadges() {
  const { messages: { workspace: copy } } = useI18n();
  return (
    <div role="img" aria-label={copy.localCall} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium tabular-nums">
      <span className="text-xs text-muted-foreground">{copy.localExample}</span>
      <span className="inline-flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5"><img src={alice} alt="" className="size-11" />{copy.alice}</span>
        <span className="inline-flex items-center gap-1">
          <ArrowRight aria-hidden="true" className="mr-1 size-3.5 text-muted-foreground" />
          <img src={bob} alt="" className="size-11" />{copy.bob}
        </span>
      </span>
    </div>
  );
}

function Stage({ order, title, detail, passed }: {
  order: number;
  title: string;
  detail: string;
  passed?: boolean;
}) {
  return (
    <li className="flex items-start gap-2 py-3">
      <span className={cn('grid size-5 shrink-0 place-items-center text-[13px] tabular-nums',
        passed === undefined ? 'text-muted-foreground' : passed ? 'text-[var(--flow-success-text)]' : 'text-destructive')}>
        {passed === undefined ? order : passed ? <Check className="size-4" /> : <CircleAlert className="size-4" />}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold">{title}</p>
        <p className="mt-0.5 text-xs leading-5 wrap-anywhere text-muted-foreground">{detail}</p>
      </div>
    </li>
  );
}

export function FirstCallGuide({ scenario, rules, featured, outlined = featured, busy, onFinished }: FirstCallGuideProps) {
  const { messages } = useI18n();
  const copy = messages.firstCall;
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<GuideState>({ phase: 'ready' });
  const [report, setReport] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const pending = 'suiteId' in state;
  const outcome = state.phase === 'result' ? state.outcome : undefined;
  const result = outcome?.result;
  const signal = result?.callChecks?.find((check) => check.rule.startsWith('CALL '));
  const audio = result?.callChecks?.find((check) => check.rule.startsWith('LINK '));
  const link = audio?.links?.[0];
  const audioDetail = link?.outboundAudio && link.inboundAudio
    ? formatMessage(copy.audioCounts, {
        caller: link.outboundAudio.nonSilentPackets,
        receiver: link.inboundAudio.nonSilentPackets,
      })
    : copy.audioHint;
  const passed = result?.execution === 'completed' && result.passed && signal?.passed && audio?.passed;

  async function exportReport() {
    if (!outcome || report === 'saving') return;
    setReport('saving');
    try {
      const path = await SaveScenarioTestReport(scenario.name, outcome.logRunId ?? '', outcome.result);
      setReport(path ? 'saved' : 'idle');
    } catch {
      setReport('error');
    }
  }

  async function start() {
    if (pending || busy) return;
    setReport('idle');
    const suiteId = crypto.getRandomValues(new Uint32Array(2)).join('-');
    setState({ phase: 'running', suiteId });
    try {
      const summary = await RunScenarioTestSuite(suiteId, [{
        scenarioId: scenario.id,
        expectations: rules.split('\n'),
        gate: '',
        localOnly: true,
      }]);
      const step = summary.results[0];
      if (summary.stopped || step.state === 'stopped') {
        setState({ phase: 'stopped' });
      } else if (step.outcome) {
        setState({ phase: 'result', outcome: step.outcome });
      } else {
        setState({ phase: 'error' });
      }
      if (step.outcome?.testRunId) onFinished?.();
    } catch {
      setState({ phase: 'error' });
    }
  }

  async function stop() {
    if (state.phase !== 'running') return;
    const { suiteId } = state;
    setState({ phase: 'stopping', suiteId });
    try {
      await StopScenarioTestSuite(suiteId);
    } catch {
      setState((previous) => previous.phase === 'stopping' && previous.suiteId === suiteId
        ? { phase: 'running', suiteId, stopFailed: true } : previous);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (pending || report === 'saving') return;
      if (next) {
        setState({ phase: 'ready' });
        setReport('idle');
      }
      setOpen(next);
    }}>
      <div className={featured ? 'order-first mb-1 flex w-full flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-4' : undefined}>
        {featured && (
          <>
            <div className="min-w-0 grow basis-60">
              <h2 className="text-sm font-semibold">{copy.title}</h2>
              <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{copy.intro}</p>
            </div>
            <LocalCallBadges />
          </>
        )}
        <DialogTrigger asChild>
          <Button type="button" size="sm" variant={outlined ? 'outline' : 'ghost'} className={cn('text-[13px]', outlined ? 'text-[var(--accent-text)]' : 'text-muted-foreground')}>
            {copy.guide}
          </Button>
        </DialogTrigger>
      </div>
      <DialogPortal>
        <DialogOverlay className="bg-black/35 backdrop-blur-none" />
        <DialogSurface className="top-1/2 left-1/2 max-h-[90vh] w-[min(92vw,30rem)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-md border bg-card p-5 text-card-foreground">
          <DialogTitle className="pr-8 text-base leading-6">{copy.title}</DialogTitle>
          <DialogDescription className="mt-2 text-[13px] leading-5">{copy.intro}</DialogDescription>
          <LocalCallBadges />
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-sm" disabled={pending || report === 'saving'} aria-label={messages.scenarioTree.suite.close} className="absolute top-4 right-4">
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
          <ol className="my-4 divide-y divide-border border-y border-border">
            <Stage order={1} title={copy.ready} detail={scenario.name} passed />
            <Stage order={2} title={copy.signal} detail="INVITE → 200 OK → ACK" passed={signal?.passed} />
            <Stage order={3} title={copy.audio} detail={audioDetail} passed={audio?.passed} />
          </ol>
          <div aria-live="polite" className="text-sm leading-5">
            {pending && <p className="flex items-center gap-2"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />{state.phase === 'stopping' ? messages.scenarioTree.suite.phase.stopping : copy.running}</p>}
            {pending && state.stopFailed && <p role="alert" className="text-destructive">{copy.stopFailed}</p>}
            {state.phase === 'ready' && busy && <p>{copy.busy}</p>}
            {state.phase === 'error' && <p role="alert" className="text-destructive">{copy.couldNotRun}</p>}
            {state.phase === 'stopped' && <p>{copy.stopped}</p>}
            {outcome && (
              <div>
                <p className={cn('font-semibold', passed ? 'text-[var(--flow-success-text)]' : 'text-destructive')}>{passed ? copy.passed : copy.failed}</p>
                {!passed && <p className="mt-1 text-[13px] text-muted-foreground">{signal?.passed ? copy.audioFailed : copy.signalFailed}</p>}
                {outcome.historyError && <p role="alert" className="mt-2 text-xs text-destructive">{copy.notSaved}</p>}
              </div>
            )}
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            {outcome && (
              <Button variant="ghost" size="sm" onClick={exportReport} disabled={report === 'saving'}>
                {messages.scenarioTest.exportReport}
              </Button>
            )}
            {outcome?.testRunId && !outcome.historyError ? (
              <Button asChild variant="outline" size="sm">
                <Link to="/flow/$id" params={{ id: scenario.id }} search={{ name: scenario.name, testRun: outcome.testRunId }}>
                  {formatMessage(copy.open, { id: outcome.testRunId })}
                </Link>
              </Button>
            ) : null}
            {pending ? (
              <Button variant="outline" size="sm" onClick={stop} disabled={state.phase === 'stopping'}>
                <Square aria-hidden="true" /> {messages.scenarioTree.actions.stop}
              </Button>
            ) : passed && !outcome?.historyError ? (
              <Button asChild size="sm"><SettingsLink section="pbx">{copy.next}</SettingsLink></Button>
            ) : (
              <Button onClick={start} disabled={busy || report === 'saving'} size="sm"><Play aria-hidden="true" />{state.phase === 'ready' ? copy.run : copy.retry}</Button>
            )}
          </div>
          {report === 'saved' && <p role="status" className="mt-2 text-xs text-muted-foreground">{messages.scenarioTest.reportSaved}</p>}
          {report === 'error' && <p role="alert" className="mt-2 text-xs text-destructive">{copy.exportError}</p>}
        </DialogSurface>
      </DialogPortal>
    </Dialog>
  );
}
