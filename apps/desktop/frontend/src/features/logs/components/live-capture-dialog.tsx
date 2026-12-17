import { useId, useMemo, useState, type ReactElement } from 'react';
import { KeyRound, Play, Radio, ShieldCheck, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { Config } from '../capture-api';
import { useLiveCapture, type CaptureView } from '../hooks/use-live-capture';
import { captureDefaults, parseCaptureConfig } from './capture-config';
import { CapturePackets } from './capture-packets';

export function LiveCaptureDialog({ trigger }: { trigger: ReactElement }) {
  const capture = useLiveCapture();
  return <Dialog open={!!capture.view} onOpenChange={capture.onOpenChange}>
    <DialogTrigger asChild>{trigger}</DialogTrigger>
    {capture.view && <CapturePanel {...capture} view={capture.view} />}
  </Dialog>;
}

type CapturePanelProps = {
  view: CaptureView;
  active: boolean;
  start: (config: Config) => void;
  stop: () => void;
  restore: () => void;
};

function CapturePanel({ view, active, start, stop, restore }: CapturePanelProps) {
  const { messages, locale } = useI18n();
  const copy = messages.liveCapture;
  const formId = useId();
  const [draft, setDraft] = useState(captureDefaults);
  const { config, problems } = useMemo(() => parseCaptureConfig(draft), [draft]);
  const { snapshot, pending, needsRefresh } = view;
  const hasSession = !!snapshot?.id;
  const restored = active && !draft.host;
  const error = view.error || snapshot?.error;
  const state = pending || (error ? 'failed' : snapshot?.state || 'idle');
  const statuses: Record<string, string> = {
    idle: copy.idle, loading: messages.runLogs.loading, starting: copy.connecting, connecting: copy.connecting,
    running: copy.running, stopping: copy.stopping, stopped: messages.runLogs.stopped,
    completed: messages.runLogs.completed, failed: messages.runLogs.failed,
  };
  const locked = active || !!pending || needsRefresh;

  function field(name: keyof Config, placeholder?: string) {
    const numeric = placeholder === undefined;
    const id = `${formId}-${name}`;
    const problem = problems[name];
    return <div className="grid min-w-0 content-start gap-1 text-xs">
      <label className="font-medium" htmlFor={id}>{copy[name]}</label>
      <Input id={id} className="h-8 bg-card px-2 font-mono text-[13px] md:text-[13px]" name={name} value={draft[name]}
        type={numeric ? 'number' : 'text'} placeholder={placeholder} required spellCheck={false}
        min={numeric ? (name === 'duration' ? 10 : 1) : undefined} max={numeric ? (name === 'duration' ? 600 : 65535) : undefined}
        aria-invalid={!!problem} aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(event) => setDraft({ ...draft, [name]: event.target.value })} />
      {problem && <p id={`${id}-problem`} className="leading-4 text-destructive">{copy[problem]}</p>}
    </div>;
  }

  return <DialogContent className={cn('flex max-h-[92dvh] w-[96vw] flex-col gap-0 overflow-hidden bg-card p-0 sm:rounded-xl',
    hasSession ? 'h-[92dvh] max-w-7xl' : 'max-w-[44rem]')}>
    <header className="operator-bar flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2 pr-12 pl-4">
      <DialogTitle className="flex items-center gap-2 text-base"><Radio aria-hidden="true" className="size-4 text-[var(--accent-text)]" />{copy.title}</DialogTitle>
      <span role="status" className={cn('inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-1 text-xs font-medium',
        state === 'running' && 'bg-[var(--flow-active-bg)] text-[var(--flow-active-text)]',
        state === 'failed' && 'bg-[var(--flow-failure-bg)] text-[var(--flow-failure-text)]')}>
        {pending || state === 'connecting' ? <Spinner className="size-3 motion-reduce:animate-none" /> : <span className="size-1.5 rounded-full bg-current" />}
        {statuses[state]}
      </span>
      {hasSession && <span className="text-xs text-muted-foreground tabular-nums">{formatMessage(copy.total, { count: snapshot.packets })}</span>}
      {!!snapshot?.dropped && <span className="text-xs text-[var(--flow-event-ink)]" title={copy.omittedHint}>
        {formatMessage(copy.omitted, { count: snapshot.dropped })}<span className="sr-only">. {copy.omittedHint}</span>
      </span>}
      {restored && <span className="text-xs text-muted-foreground">{copy.restored}</span>}
      {active && <Button className="ml-auto" size="sm" variant="destructive" disabled={!!pending} onClick={stop}>
        <Square aria-hidden="true" className="size-3 fill-current" />{copy.stop}
      </Button>}
    </header>
    {error && <div role="alert" className="flex max-h-24 shrink-0 items-center gap-3 overflow-auto border-b bg-[var(--flow-failure-bg)] px-4 py-2 text-xs text-[var(--flow-failure-text)]">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{error}</span>
      {needsRefresh && <Button size="sm" variant="outline" onClick={restore}>{messages.runLogs.retry}</Button>}
    </div>}
    <div className={cn('flex min-h-0 flex-col overflow-auto', hasSession && 'flex-1 md:flex-row md:overflow-hidden')}>
      {!restored && <form id={formId} autoComplete="off"
        className={cn('grid shrink-0 content-start items-start gap-4 p-4',
          hasSession ? 'border-b bg-muted/40 md:w-[17rem] md:overflow-auto md:border-r md:border-b-0' : 'sm:grid-cols-2 sm:gap-6')}
        onSubmit={(event) => {
          event.preventDefault();
          if (config && !locked) start(config);
        }}>
        <fieldset disabled={locked} className="grid min-w-0 gap-2.5">
          <legend className="operator-section-title mb-2">{copy.server}</legend>
          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">{field('host', 'pbx.example.org')}{field('port')}</div>
          <div className="grid grid-cols-2 gap-2">{field('user', 'capture')}{field('interface', 'eth0')}</div>
          <p className="flex gap-2 text-xs leading-5 text-muted-foreground"><KeyRound aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{copy.access}</p>
        </fieldset>
        <fieldset disabled={locked} className="grid min-w-0 gap-2.5">
          <legend className="operator-section-title mb-2">{copy.scope}</legend>
          {field('address', '192.0.2.10')}
          <div className="grid grid-cols-2 gap-2">{field('sipPort')}{field('duration')}</div>
          <div className="grid grid-cols-2 gap-2">{field('rtpStart')}{field('rtpEnd')}</div>
        </fieldset>
      </form>}
      {hasSession && <CapturePackets key={snapshot.id} snapshot={snapshot} />}
    </div>
    <footer className="max-h-[38dvh] shrink-0 space-y-2 overflow-auto border-t bg-muted/40 px-4 py-3 text-xs leading-5">
      <DialogDescription className="flex items-start gap-2 text-xs leading-5">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--accent-text)]" />
        <span>{copy.privacy} {copy.limits}</span>
      </DialogDescription>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="mr-auto font-medium">{copy.closeHint}</p>
        {!config && !locked && <span className="text-muted-foreground">{locale === 'ko' ? '모든 항목을 입력하세요.' : 'All fields are required.'}</span>}
        {!active && <Button size="sm" type="submit" form={formId} disabled={locked || !config}>
          <Play aria-hidden="true" className="size-3.5 fill-current" />{copy.start}
        </Button>}
      </div>
    </footer>
  </DialogContent>;
}
