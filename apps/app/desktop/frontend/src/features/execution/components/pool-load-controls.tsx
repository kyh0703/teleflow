import { useId, useState } from 'react';
import { Check, ListEnd, Minus, Pause, Play, Plus, SlidersHorizontal } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Slider } from '@/components/ui/slider';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group';
import { Spinner } from '@/components/ui/spinner';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { redactSip } from '../lib/redact-sip';
import { poolLoadCopy } from './pool-load-messages';
import type { PoolLoadSample } from './pool-load-monitor';

export interface PoolControlHandlers {
  onApply?: (poolId: string, cps: number, concurrency: number) => Promise<void>;
  onControl?: (poolId: string, action: string, value: number) => Promise<void>;
}

interface TargetProps {
  label: string;
  min: number;
  max: number;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

function inRange(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function Target({ label, min, max, value, disabled, onChange }: TargetProps) {
  const { locale } = useI18n();
  const text = poolLoadCopy[locale];
  const id = useId();
  const number = Number(value);
  const bounded = Math.min(max, Math.max(min, Math.round(number)));
  const fixed = min === max;
  return <div className="grid min-w-0 gap-1.5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <label className="font-medium" htmlFor={id}>{label}</label>
      <span className="text-[11px] tabular-nums text-muted-foreground">{min.toLocaleString(locale)}–{max.toLocaleString(locale)}</span>
    </div>
    <InputGroup className="h-8 bg-background">
      <InputGroupAddon><InputGroupButton size="icon-xs" aria-label={formatMessage(text.decrease, { label })}
        disabled={disabled || number <= min} onClick={() => onChange(String(Math.min(max, Math.ceil(number) - 1)))}><Minus aria-hidden="true" /></InputGroupButton></InputGroupAddon>
      <InputGroupInput id={id} type="number" inputMode="numeric" min={min} max={max} step={1} required value={value}
        disabled={disabled || fixed} aria-invalid={!inRange(number, min, max)} onChange={event => onChange(event.target.value)}
        onBlur={() => { if (value && Number.isInteger(number) && number !== bounded) onChange(String(bounded)); }}
        className="h-8 bg-background px-1 text-center font-semibold tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
      <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label={formatMessage(text.increase, { label })}
        disabled={disabled || number >= max} onClick={() => onChange(String(Math.max(min, Math.floor(number) + 1)))}><Plus aria-hidden="true" /></InputGroupButton></InputGroupAddon>
    </InputGroup>
    {!fixed && <Slider aria-label={label} min={min} max={max} step={1} value={bounded} disabled={disabled} onValueChange={next => onChange(String(next))} />}
  </div>;
}

type Action = 'limits' | 'total' | 'pause' | 'resume' | 'drain';
type Feedback = { action: Action; status: 'pending' | 'applied' } | { status: 'error'; error: string };

export function PoolLoadControls({ sample, onApply, onControl }: PoolControlHandlers & { sample: PoolLoadSample }) {
  const { locale, messages: { scenarioTest: copy } } = useI18n();
  const text = poolLoadCopy[locale];
  const [draft, setDraft] = useState<{ rate?: string; limit?: string; total?: string }>({});
  const [feedback, setFeedback] = useState<Feedback>();
  const drainHint = useId();
  const rate = draft.rate ?? String(sample.targetCps);
  const limit = draft.limit ?? String(sample.targetConcurrency);
  const total = draft.total ?? String(sample.planned);
  const maxRate = sample.maxCps ?? 0;
  const maxLimit = sample.maxConcurrency ?? 0;
  const minTotal = Math.max(1, sample.started);
  const maxTotal = sample.maxTotal ?? 0;
  const valid = inRange(Number(rate), 1, maxRate) && inRange(Number(limit), 1, maxLimit);
  const validTotal = inRange(Number(total), minTotal, maxTotal);
  const pending = feedback?.status === 'pending';
  const limitsDisabled = pending || !valid || (Number(rate) === sample.targetCps && Number(limit) === sample.targetConcurrency);
  const totalDisabled = pending || !validTotal || Number(total) === sample.planned;
  const toggle = sample.paused ? 'resume' : 'pause';

  function edit(field: keyof typeof draft, value: string) {
    const current = field === 'rate' ? sample.targetCps : field === 'limit' ? sample.targetConcurrency : sample.planned;
    setDraft({ ...draft, [field]: value === String(current) ? undefined : value });
    setFeedback(undefined);
  }

  async function apply(action: Action, request: () => Promise<void>) {
    setFeedback({ action, status: 'pending' });
    try {
      await request();
      if (action === 'limits') setDraft({ total: draft.total });
      if (action === 'total') setDraft({ rate: draft.rate, limit: draft.limit });
      setFeedback({ action, status: 'applied' });
    } catch (cause) {
      setFeedback({ status: 'error', error: redactSip(cause instanceof Error ? cause.message : String(cause)) });
    }
  }

  return <Collapsible asChild>
    <aside aria-label={copy.liveLimits} className="@container/controls min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <CollapsibleTrigger asChild>
          <Button variant="outline" size="sm" className="aria-expanded:border-primary/40 aria-expanded:bg-accent">
            <SlidersHorizontal aria-hidden />{text.adjust}
          </Button>
        </CollapsibleTrigger>
        {onControl && <>
          <Button type="button" variant={sample.paused ? 'default' : 'secondary'} size="sm" disabled={pending}
            onClick={() => void apply(toggle, () => onControl(sample.poolId, toggle, 0))}>
            {sample.paused ? <Play aria-hidden /> : <Pause aria-hidden />}{text[toggle]}
          </Button>
          <Button type="button" variant="outline" size="sm" className="text-[var(--flow-event-ink)]" disabled={pending}
            title={text.drainHint} aria-describedby={drainHint} onClick={() => void apply('drain', () => onControl(sample.poolId, 'drain', 0))}>
            <ListEnd aria-hidden />{text.drain}
          </Button>
          <span id={drainHint} className="sr-only">{text.drainHint}</span>
        </>}
        {pending && <p role="status" className="flex items-center gap-1.5 text-muted-foreground"><Spinner />{copy.applyingLoad}</p>}
        {feedback?.status === 'applied' && <p role="status" className="flex items-center gap-1.5 font-medium text-[var(--flow-success-text)]">
          <Check aria-hidden="true" className="size-4" />{feedback.action === 'limits' ? copy.loadApplied : text.success[feedback.action]}
        </p>}
        {feedback?.status === 'error' && <p role="alert" className="wrap-anywhere text-destructive">{feedback.error}</p>}
      </div>
      <CollapsibleContent className="mt-2 grid min-w-0 items-start gap-4 rounded-lg border bg-card p-3 @min-[46rem]/controls:grid-cols-[2fr_1fr]">
        {onApply && <form aria-label={copy.liveLimits} className="grid min-w-0 gap-3 @min-[27rem]/controls:grid-cols-2"
          onSubmit={event => {
            event.preventDefault();
            if (!limitsDisabled) void apply('limits', () => onApply(sample.poolId, Number(rate), Number(limit)));
          }}>
          <Target label={copy.targetCps} min={1} max={maxRate} value={rate} disabled={pending} onChange={value => edit('rate', value)} />
          <Target label={copy.concurrentLimit} min={1} max={maxLimit} value={limit} disabled={pending} onChange={value => edit('limit', value)} />
          <div className="col-span-full flex items-center justify-between gap-3">
            {!valid ? <p className="text-destructive">{formatMessage(copy.loadRange, { rate: maxRate, slots: maxLimit })}</p>
              : <p className="text-muted-foreground">{Number(limit) < sample.active ? copy.drainLoad : copy.runOnly}</p>}
            <Button type="submit" size="sm" disabled={limitsDisabled}>{copy.applyLoad}</Button>
          </div>
        </form>}
        {onControl && sample.planned != null && maxTotal >= minTotal && <form className="grid min-w-0 gap-3 @min-[46rem]/controls:border-l @min-[46rem]/controls:pl-4"
          onSubmit={event => {
            event.preventDefault();
            if (!totalDisabled) void apply('total', () => onControl(sample.poolId, 'total', Number(total)));
          }}>
          <Target label={copy.total} min={minTotal} max={maxTotal} value={total} disabled={pending} onChange={value => edit('total', value)} />
          {!validTotal && <p className="text-destructive">{formatMessage(text.totalRange, { min: minTotal, max: maxTotal })}</p>}
          <Button type="submit" size="sm" variant="outline" disabled={totalDisabled}>{text.applyTotal}</Button>
        </form>}
      </CollapsibleContent>
    </aside>
  </Collapsible>;
}
