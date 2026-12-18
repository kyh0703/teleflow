import { useIsMutating } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeftRight, ArrowRight, CircleAlert, CircleDot, FileSearch, FileText, FolderOpen, LoaderCircle, PhoneCall, Search, ShieldCheck, Workflow, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import queryClient, { runTransientMutation } from '@/lib/query-client';
import { cn } from '@/lib/utils';
import { CreatePCAPScenario, ReleasePCAP, SelectPCAP } from '../../../bindings/teleflow/apps/app/desktop/app';
import type { Call, Preview } from '../../../bindings/teleflow/internal/app/pcapimport/models';
import { CaptureSaveControls } from './capture-save-controls';
import { audioMutation, PcapAudio } from './pcap-audio';
import { PcapCallPreview } from './pcap-call-preview';
import { PcapFlow } from './pcap-flow';

const pickerErrors = ['too-large', 'invalid-file', 'no-sip', 'limit', 'unavailable', 'stale'] as const;
const results = ['all', 'answered', 'rejected', 'cancelled', 'blocked'] as const;
const resultColors = {
  answered: 'text-[var(--flow-success-text)]',
  rejected: 'text-[var(--flow-event-ink)]',
  cancelled: 'text-[var(--flow-command-ink)]',
  blocked: 'text-destructive',
};
type PickerError = typeof pickerErrors[number] | 'read';
type Result = typeof results[number];
type Save = (index: number, name: string, keepTiming: boolean) => Promise<'save' | 'open' | void>;

function resultOf(call: Call) {
  if (call.blocked) return 'blocked';
  if (call.finalCode === 487 && call.steps.some((step) => step.kind === 'cancel')) return 'cancelled';
  return call.finalCode >= 200 && call.finalCode < 300 ? 'answered' : 'rejected';
}

function CreateScenario({ index, saving, save }: { index: number; saving: boolean; save: Save }) {
  const { messages: { pcapImport: copy } } = useI18n();
  const id = useId();
  const [name, setName] = useState(() => formatMessage(copy.defaultName, { number: index + 1 }));
  const [keepTiming, setKeepTiming] = useState(true);
  const [error, setError] = useState<'save' | 'open'>();
  const trimmed = name.trim();
  const disabled = !trimmed || trimmed.length > 100 || saving || error === 'open';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setError(undefined);
    const failure = await save(index, trimmed, keepTiming);
    if (failure) setError(failure);
  }

  return (
    <form className="space-y-3 p-3" autoComplete="off" onSubmit={submit}>
      <div className="space-y-1.5">
        <label className="font-medium" htmlFor={`${id}-name`}>{copy.name}</label>
        <Input id={`${id}-name`} className="h-8 text-[13px] md:text-[13px]" maxLength={100} required value={name}
          aria-invalid={!trimmed} aria-describedby={!trimmed ? `${id}-required` : undefined}
          onChange={(event) => setName(event.currentTarget.value)} />
        {!trimmed && <p id={`${id}-required`} className="text-xs text-destructive">{copy.nameRequired}</p>}
      </div>
      <div>
        <div className="flex items-center justify-between gap-3">
          <label className="cursor-pointer font-medium" htmlFor={id}>{copy.timing}</label>
          <Switch id={id} aria-describedby={`${id}-timing`} checked={keepTiming} onCheckedChange={setKeepTiming} />
        </div>
        <p className="mt-1 text-xs leading-[1.125rem] text-muted-foreground" id={`${id}-timing`}>{keepTiming ? copy.keep : copy.fast}</p>
      </div>
      <div>
        <Button type="submit" className="w-full" aria-describedby={`${id}-local`} disabled={disabled}>
          {saving ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <Workflow aria-hidden="true" />}
          {saving ? copy.saving : copy.create}
        </Button>
        <p id={`${id}-local`} className="mt-2 text-xs leading-[1.125rem] text-muted-foreground"><strong className="font-medium text-foreground">{copy.local}.</strong> {copy.safe}</p>
      </div>
      {error && <p role="alert" className="rounded-md bg-[var(--flow-failure-bg)] p-2 text-xs leading-5 text-destructive">{copy.errors[error]}</p>}
    </form>
  );
}

function CallBrowser({ preview, busy, saving, save }: { preview: Preview; busy: boolean; saving: boolean; save: Save }) {
  const { calls, token, flow } = preview;
  const [view, setView] = useState<'calls' | 'flow' | 'leg'>(calls.length ? 'calls' : 'flow');
  const { messages: { pcapImport: copy } } = useI18n();
  const group = useId();
  const flowButton = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Result>('all');
  const [chosen, setChosen] = useState<number>();
  const search = query.trim().toLowerCase();
  const visible: number[] = [];
  calls.forEach((call, index) => {
    const outcome = resultOf(call);
    if (result !== 'all' && outcome !== result) return;
    if (search && !call.caller.toLowerCase().includes(search) && !call.receiver.toLowerCase().includes(search)
      && !call.callId.toLowerCase().includes(search) && !copy.results[outcome].toLowerCase().includes(search)
      && !(call.finalCode && String(call.finalCode).includes(search))) return;
    visible.push(index);
  });
  const selected = chosen !== undefined && visible.includes(chosen) ? chosen : visible.find((index) => !calls[index].blocked) ?? visible[0];

  function filter(nextQuery: string, nextResult: Result) {
    if (selected !== undefined) setChosen(selected);
    setQuery(nextQuery);
    setResult(nextResult);
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="operator-panel flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
        <CaptureSummary preview={preview} />
        {calls.length ? (
          <div className="flex max-w-full flex-wrap items-center gap-0.5 rounded-lg bg-muted p-0.5">
            <Button type="button" variant="ghost" size="sm" aria-pressed={view === 'calls'} onClick={() => setView('calls')}
              className="h-7 text-xs text-muted-foreground aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs">
              <PhoneCall aria-hidden="true" />{copy.scenarios}
            </Button>
            <Button ref={flowButton} type="button" variant="ghost" size="sm" aria-pressed={view !== 'calls'} onClick={() => setView('flow')}
              className="h-7 text-xs text-muted-foreground aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs">
              <ArrowLeftRight aria-hidden="true" />{copy.flow}
            </Button>
          </div>
        ) : <p className="text-xs text-muted-foreground">{copy.noCalls}</p>}
      </div>
      {view !== 'calls' && <PcapFlow key={view} flow={flow} call={view === 'leg' && selected !== undefined ? calls[selected] : undefined} />}
      {!!calls.length && <div hidden={view !== 'calls'}>
      <div className="grid grid-cols-1 items-start gap-3 @min-[46rem]/pcap:grid-cols-[14rem_minmax(0,1fr)] @min-[60rem]/pcap:grid-cols-[15rem_minmax(0,1fr)] @min-[67rem]/pcap:grid-cols-[17rem_minmax(0,1fr)] @min-[75rem]/pcap:grid-cols-[19rem_minmax(0,1fr)]">
      <section className="operator-panel min-w-0 overflow-hidden" aria-label={copy.calls}>
        <div className="space-y-2 border-b p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="operator-section-title mr-auto">{copy.calls} <span className="text-xs font-normal text-muted-foreground tabular-nums" aria-live="polite">{visible.length} / {calls.length}</span></h2>
            <SelectField className="h-7 w-auto bg-card px-1.5 text-xs font-medium"
              aria-label={copy.filter} value={result} disabled={busy} onValueChange={(value) => filter(query, value as Result)}>
              {results.map((key) => <SelectOption key={key} value={key}>{copy.results[key]}</SelectOption>)}
            </SelectField>
          </div>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-8 pl-8 text-xs md:text-xs" type="search" value={query} aria-label={copy.search} placeholder={copy.search}
              spellCheck={false} autoComplete="off" onChange={(event) => filter(event.currentTarget.value, result)} />
          </div>
        </div>
        {visible.length ? (
          <RadioGroup className="block max-h-52 divide-y overflow-y-auto @min-[46rem]/pcap:max-h-[clamp(17rem,100dvh-19rem,42rem)]"
            aria-label={copy.calls} name={group} value={String(selected)} disabled={busy} onValueChange={(value) => setChosen(Number(value))}>
            {visible.map((index) => {
              const call = calls[index];
              const outcome = resultOf(call);
              return (
                <label key={index} className="relative block cursor-pointer [contain-intrinsic-block-size:auto_76px] [content-visibility:auto]">
                  <RadioGroupItem className="peer sr-only" value={String(index)} />
                  <span className="block space-y-1 border-l-[3px] border-transparent px-3 py-2.5 hover:bg-muted/60 peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-accent/70 peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-ring">
                    <span className="flex items-center gap-2 text-xs tabular-nums">
                      <span className="font-semibold">#{index + 1}</span>
                      <span className={cn('mr-auto font-medium', resultColors[outcome])}>
                        {call.finalCode > 0 && `${call.finalCode} `}{copy.results[outcome]}
                      </span>
                      <span className="text-muted-foreground">{(call.durationMs / 1000).toFixed(2)} s</span>
                    </span>
                    <span className="flex items-center gap-1 font-mono text-xs">
                      <span className="truncate" title={call.caller}>{call.caller || '—'}</span>
                      <ArrowRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
                      <span className="truncate" title={call.receiver}>{call.receiver || '—'}</span>
                    </span>
                    <span className="block truncate font-mono text-[11px] text-muted-foreground" title={call.callId}>{call.callId}</span>
                  </span>
                </label>
              );
            })}
          </RadioGroup>
        ) : (
          <div className="space-y-2 p-4 text-center text-xs text-muted-foreground">
            <p role="status">{copy.noMatch}</p>
            <Button type="button" variant="link" size="sm" onClick={() => filter('', 'all')}>{copy.clear}</Button>
          </div>
        )}
      </section>
      {selected !== undefined && (
        <PcapCallPreview key={selected} call={calls[selected]} number={selected + 1} onShowFlow={() => {
          setView('leg');
          flowButton.current?.focus();
        }}
          audio={view === 'calls' && calls[selected].audio && <PcapAudio token={token} index={selected} status={calls[selected].audio} />}>
          <CreateScenario index={selected} saving={saving} save={save} />
        </PcapCallPreview>
      )}
      </div>
      </div>}
    </div>
  );
}

function CaptureSummary({ preview }: { preview: Preview }) {
  const { messages: { pcapImport: copy }, locale } = useI18n();
  return (
    <div className="flex min-w-0 flex-[1_1_34rem] flex-wrap items-center gap-x-4 gap-y-2" role="status">
      <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-2">
        <FileText aria-hidden="true" className="size-4 shrink-0 text-[var(--accent-text)]" />
        <span className="truncate font-medium" title={preview.name}>{preview.name}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{preview.format}</span>
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs [&_dd]:font-semibold [&_dd]:tabular-nums [&_dt]:text-muted-foreground">
        {(['packets', 'messages', 'skipped'] as const).map((field) => (
          <div key={field} className="flex items-center gap-2"><dt>{copy[field]}</dt><dd>{preview[field].toLocaleString(locale)}</dd></div>
        ))}
      </dl>
    </div>
  );
}

function release(token: string) {
  void runTransientMutation(['pcap', 'release'], () => ReleasePCAP(token))
    .catch(() => console.warn('Could not release the previous capture'));
}

export function PcapImportPage() {
  const { messages: { pcapImport: copy } } = useI18n();
  const navigate = useNavigate();
  const page = useRef<HTMLDivElement>(null);
  const captureId = useId();
  const [captureOpen, setCaptureOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pending, setPending] = useState<'select' | 'create'>();
  const [error, setError] = useState<PickerError>();
  const busy = useIsMutating({ mutationKey: audioMutation }, queryClient) > 0 || !!pending;
  const token = preview?.token;
  useEffect(() => () => { if (token) release(token); }, [token]);

  function showPreview(capture: Preview) {
    if (!page.current) {
      release(capture.token);
      return;
    }
    setPreview(capture);
    setCaptureOpen(false);
    setError(undefined);
  }

  async function select() {
    setPending('select');
    setError(undefined);
    try {
      const capture = await runTransientMutation(['pcap', 'select'], SelectPCAP);
      if (capture) showPreview(capture);
    } catch (cause) {
      const message = String(cause);
      setError(pickerErrors.find((key) => message.includes(key)) ?? 'read');
      setPreview(null);
    } finally {
      setPending(undefined);
    }
  }

  const save: Save = async (index, name, keepTiming) => {
    if (!preview || pending) return;
    setPending('create');
    let saved = false;
    try {
      const id = await runTransientMutation(['pcap', 'create'], () => CreatePCAPScenario(preview.token, index, name, keepTiming));
      saved = true;
      if (page.current) await navigate({ to: '/flow/$id', params: { id }, search: { name } });
    } catch (cause) {
      if (saved) return 'open';
      if (!String(cause).includes('stale')) return 'save';
      setPreview(null);
      setError('stale');
    } finally {
      setPending(undefined);
    }
  };

  const picker = (
    <Button type="button" size={preview ? 'sm' : 'default'} variant={preview ? 'outline' : 'default'} disabled={busy} onClick={select}>
      {pending === 'select' ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <FolderOpen aria-hidden="true" />}
      {pending === 'select' ? copy.reading : preview ? copy.replace : copy.choose}
    </Button>
  );
  return (
    <div ref={page} className="operator-surface @container/pcap h-full min-h-0 min-w-0 overflow-y-auto text-[13px] text-foreground">
      <header className="operator-bar flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
        <h1 className="text-base font-semibold tracking-tight">{copy.title}</h1>
        {preview && <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant={captureOpen ? 'secondary' : 'ghost'} size="sm"
            aria-expanded={captureOpen} aria-controls={captureId} onClick={() => setCaptureOpen(!captureOpen)}>
            <CircleDot aria-hidden="true" />{copy.localCapture}
          </Button>
          {picker}
          <Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label={copy.closeCapture} title={copy.closeCapture} onClick={() => setPreview(null)}>
            <X aria-hidden="true" />
          </Button>
        </div>}
      </header>
      <div className={cn('mx-auto grid grid-cols-1 gap-3 p-3 @min-[46rem]/pcap:p-4',
        preview ? 'max-w-[1440px]' : 'max-w-6xl @min-[46rem]/pcap:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]')}>
        {error && <p role="alert" className="col-span-full flex items-start gap-2 rounded-lg border border-destructive/25 bg-[var(--flow-failure-bg)] p-3 leading-5 text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{copy.errors[error]}
        </p>}
        {!preview && <section className="operator-panel flex min-w-0 flex-col overflow-hidden">
          <div className="flex flex-1 flex-col items-start gap-3 p-4">
            <h2 className="operator-section-title flex items-center gap-2">
              <FileSearch aria-hidden="true" className="size-4 text-[var(--accent-text)]" />{copy.open}
            </h2>
            <p className="leading-5 text-muted-foreground">{copy.description}</p>
            <div className="mt-auto flex flex-wrap items-center gap-3">
              {picker}
              <p className="text-xs text-muted-foreground">{copy.formats}</p>
            </div>
          </div>
          <div className="flex items-start gap-2 border-t bg-muted/40 px-4 py-3 text-xs leading-5">
            <Workflow aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <p><strong className="font-medium">{copy.local}.</strong> <span className="text-muted-foreground">{copy.safe}</span></p>
          </div>
        </section>}
        <div id={captureId} hidden={!!preview && !captureOpen} className="min-w-0">
          <CaptureSaveControls onPreview={showPreview} disabled={busy} />
        </div>
        {preview && <fieldset className="min-w-0" disabled={busy}>
          <CallBrowser key={preview.token} preview={preview} busy={busy} saving={pending === 'create'} save={save} />
        </fieldset>}
        <p className="col-span-full flex items-start gap-2 text-xs leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{copy.privacy}
        </p>
      </div>
    </div>
  );
}
