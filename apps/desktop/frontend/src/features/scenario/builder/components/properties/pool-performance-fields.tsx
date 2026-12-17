import { useId, useState } from 'react';
import { ChevronDown, Minus, Plus, Repeat2, ShieldCheck, Trash2, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText } from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/lib/i18n/provider';
import {
  isPoolLoadPlan, MAX_POOL_STAGES, poolLimits, poolPerformanceIssue, poolTargets, stageFields,
  stageLimits, stopFields, validPoolNumber, validStageNumber,
} from '../../lib/pool-load-plan';
import { poolPerformance } from '../../lib/pool-performance-messages';
import type { PoolLoadPlan, PoolLoadStage, StartPoolNode } from '../../types/scenario';

type PoolData = Partial<StartPoolNode['data']>;
interface PoolPerformanceFieldsProps {
  data: PoolData;
  onUpdate: (patch: PoolData) => void;
  disabled?: boolean;
}

const profiles = [
  { key: 'fixed', icon: Minus },
  { key: 'ramp', icon: TrendingUp },
  { key: 'repeat', icon: Repeat2 },
] as const;
const firstStageTarget = { cps: 'cps', maxCall: undefined, concurrencyCall: 'concurrent' } as const;
const numericStyle = 'tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

interface NumberFieldProps {
  field: keyof typeof poolLimits;
  unit: string;
  value?: string | number;
  staged?: boolean;
  disabled: boolean;
  errorId: string;
  onChange: (value: number | undefined) => void;
}

function NumberField({ field, unit, value, staged, disabled, errorId, onChange }: NumberFieldProps) {
  const { locale } = useI18n();
  const copy = poolPerformance[locale];
  const id = useId();
  const label = copy[field];
  const target = field === 'cps' || field === 'maxCall' || field === 'concurrencyCall';
  const percentage = field === 'minAsr' || field === 'maxLossPercent';
  const max = staged && field === 'cps' ? stageLimits.cps : poolLimits[field];
  const numeric = Number(value);
  const invalid = (target || value !== undefined) && (!validPoolNumber(field, value) || (max !== undefined && numeric > max));
  const step = Number.isFinite(numeric) ? Math.trunc(numeric) : 0;
  return (
    <div className="flex min-w-0 flex-col justify-end gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5">
        <Label className="text-xs font-medium leading-4" htmlFor={id}>{label}</Label>
        {max !== undefined && (target || field === 'durationSeconds') && (
          <span className="text-[11px] leading-4 text-muted-foreground tabular-nums">≤ {max.toLocaleString(locale)}</span>
        )}
      </div>
      <InputGroup className="bg-card">
        {target && (
          <InputGroupButton className="ml-1 text-muted-foreground" size="icon-xs" aria-label={copy.decrease(label)}
            disabled={disabled || step <= 1} onClick={() => onChange(Math.min(step - 1, max ?? step))}>
            <Minus />
          </InputGroupButton>
        )}
        <InputGroupInput
          className={`${numericStyle} ${target ? 'px-1.5 text-center font-semibold text-[var(--accent-text)] md:text-base' : ''}`}
          id={id} type="number" inputMode={percentage ? 'decimal' : 'numeric'}
          min={percentage ? 0 : 1} max={max} step={percentage ? 'any' : 1}
          value={value ?? ''} placeholder={target || field === 'minSamples' ? '1' : copy.off}
          aria-describedby={invalid ? `${id}-unit ${errorId}` : `${id}-unit`}
          aria-invalid={invalid} required={target} disabled={disabled}
          onChange={({ currentTarget }) => onChange(currentTarget.value === '' ? undefined : currentTarget.valueAsNumber)}
        />
        <InputGroupAddon className="gap-1" align="inline-end">
          <InputGroupText className="text-xs whitespace-nowrap" id={`${id}-unit`}>{unit}</InputGroupText>
          {target && (
            <InputGroupButton size="icon-xs" aria-label={copy.increase(label)}
              disabled={disabled || (max !== undefined && numeric >= max)} onClick={() => onChange(Math.max(1, step + 1))}>
              <Plus />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

function withStageValue(stages: PoolLoadStage[], index: number, key: keyof PoolLoadStage, value: number) {
  const next = stages.slice();
  next[index] = { ...stages[index], [key]: value };
  return next;
}

interface StagesProps {
  stages: PoolLoadStage[];
  repeat: boolean;
  disabled: boolean;
  errorId: string;
  onChange: (stages: PoolLoadStage[]) => void;
}

function Stages({ stages, repeat, disabled, errorId, onChange }: StagesProps) {
  const { locale } = useI18n();
  const copy = poolPerformance[locale];
  let seconds = 0;
  let peak = 1;
  for (const stage of stages) {
    seconds += stage.seconds;
    peak = Math.max(peak, stage.cps);
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h5 className="text-sm font-medium">{copy.stages}</h5>
        <span className="text-xs text-muted-foreground tabular-nums">
          {repeat ? copy.cycle : copy.total} · {seconds.toLocaleString(locale)} {copy.seconds}
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border">
        {stages.length > 1 && (
          <div aria-hidden className="flex h-9 items-end gap-px border-b bg-muted/40">
            {stages.map((stage, index) => (
              <div key={index} className="min-w-px border-t-2 border-primary bg-primary/15"
                style={{ flex: Math.max(0, stage.seconds), height: `${Math.max(0, stage.cps) / peak * 100}%` }} />
            ))}
          </div>
        )}
        <div className="max-h-64 overflow-y-auto">
          <Table className="min-w-60 table-fixed tabular-nums">
            <TableHeader className="bg-muted/60">
              <TableRow className="text-[11px] @sm/pool:text-xs">
                <TableHead className="h-8 w-7 px-1 text-center text-muted-foreground" scope="col">#</TableHead>
                {stageFields.map((key) => (
                  <TableHead key={key} className="h-8 px-1 text-center text-muted-foreground" scope="col">{copy.stageHead[key]}</TableHead>
                ))}
                <TableHead className="h-8 w-10 px-0" scope="col" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {stages.map((stage, index) => (
                <TableRow key={index}>
                  <th className="text-xs font-normal text-muted-foreground" scope="row">{index + 1}</th>
                  {stageFields.map((key) => {
                    const invalid = !validStageNumber(key, stage[key]);
                    return (
                      <TableCell key={key} className="px-0.5 py-1 @sm/pool:px-1.5">
                        <Input className={`${numericStyle} h-8 bg-card px-1 text-center text-sm shadow-none`}
                          type="number" inputMode="numeric" min={1} max={stageLimits[key]} step={1}
                          aria-label={copy.stageLabel(index + 1, copy.stageField[key])}
                          aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
                          value={stage[key] || ''} required disabled={disabled}
                          onChange={({ currentTarget }) => onChange(withStageValue(stages, index, key, Number(currentTarget.value)))} />
                      </TableCell>
                    );
                  })}
                  <TableCell className="p-1 text-center">
                    <Button className="text-muted-foreground hover:text-destructive" type="button" size="icon-sm" variant="ghost"
                      aria-label={copy.removeStage(index + 1)} disabled={disabled || stages.length === 1}
                      onClick={() => onChange(stages.filter((_, row) => index !== row))}>
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center justify-between border-t px-2 py-1">
          <Button type="button" size="sm" variant="ghost" className="text-xs text-[var(--accent-text)]"
            disabled={disabled || stages.length >= MAX_POOL_STAGES} onClick={() => onChange([...stages, stages[stages.length - 1]])}>
            <Plus /> {copy.addStage}
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums">{stages.length} / {MAX_POOL_STAGES}</span>
        </div>
      </div>
    </div>
  );
}

export function PoolPerformanceFields({ data, onUpdate, disabled = false }: PoolPerformanceFieldsProps) {
  const { locale, messages: { flowEditor } } = useI18n();
  const copy = poolPerformance[locale];
  const id = useId();
  const errorId = `${id}-error`;
  const issue = poolPerformanceIssue(data, locale);
  const plan = data.loadPlan;
  const [showStop, setShowStop] = useState(() => stopFields.some((key) => plan?.[key] !== undefined));
  if (issue && plan !== undefined && !isPoolLoadPlan(plan)) {
    return (
      <section className="space-y-2">
        <h4 className="text-base font-semibold">{copy.title}</h4>
        <p className="text-xs text-destructive" role="alert">{issue}</p>
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onUpdate({ loadPlan: undefined })}>{copy.reset}</Button>
      </section>
    );
  }
  const stages = plan?.stages;
  const first = stages?.[0];
  const mode = !first ? 'fixed' : plan?.repeat ? 'repeat' : 'ramp';
  const activeLimits = stopFields.reduce((count, key) => count + Number(key !== 'minSamples' && plan?.[key] !== undefined), 0);
  const units = {
    cps: copy.callsPerSecond, maxCall: copy.calls, concurrencyCall: copy.concurrent, minAsr: '%',
    maxPddMs: 'ms', maxLossPercent: '%', maxFailures: copy.calls, minSamples: copy.samples,
  };

  function updatePlan(patch: PoolLoadPlan) {
    const next = { ...plan, ...patch };
    for (const key of Object.keys(patch) as (keyof PoolLoadPlan)[]) {
      if (next[key] === undefined) delete next[key];
    }
    onUpdate({ loadPlan: Object.keys(next).length ? next : undefined });
  }

  function changeProfile(profile: typeof mode) {
    if (profile === 'fixed') {
      updatePlan({ stages: undefined, repeat: undefined });
      return;
    }
    const initial = first ? stages : [{ seconds: 30, cps: Number(data.cps ?? 1), concurrent: Number(data.concurrencyCall ?? 1) }];
    updatePlan({ stages: initial, repeat: profile === 'repeat' || undefined });
  }

  function changeStages(next: PoolLoadStage[]) {
    const patch: PoolData = { loadPlan: { ...plan, stages: next } };
    if (first?.cps !== next[0].cps) patch.cps = next[0].cps;
    if (first?.concurrent !== next[0].concurrent) patch.concurrencyCall = next[0].concurrent;
    onUpdate(patch);
  }

  return (
    <section className="@container/pool min-w-0 space-y-3" aria-labelledby={`${id}-title`}>
      <div className="flex flex-col gap-2 @md/pool:flex-row @md/pool:items-center @md/pool:justify-between">
        <h4 className="text-base font-semibold text-foreground" id={`${id}-title`}>{copy.title}</h4>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" role="group" aria-label={copy.profile}>
          {profiles.map(({ key, icon: Icon }) => (
            <Button key={key} className="h-7 gap-1 px-1 text-xs text-muted-foreground has-[>svg]:px-1.5 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs @sm/pool:has-[>svg]:px-3"
              type="button" size="sm" variant="ghost" aria-pressed={mode === key} disabled={disabled}
              onClick={() => changeProfile(key)}>
              <Icon className="hidden size-3.5 @xs/pool:block" />{copy[key]}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 @sm/pool:grid-cols-2 @3xl/pool:grid-cols-4">
        {poolTargets.map((field) => {
          const stageField = firstStageTarget[field];
          const value = first && stageField ? first[stageField] || '' : data[field];
          return (
            <NumberField key={field} field={field} unit={units[field]} value={value}
              staged={Boolean(first)} errorId={errorId} disabled={disabled} onChange={(next) => {
                if (first && stages && stageField) changeStages(withStageValue(stages, 0, stageField, next ?? 0));
                else onUpdate({ [field]: next ?? '' });
              }} />
          );
        })}
        <NumberField field="durationSeconds" unit={copy.seconds} value={plan?.durationSeconds}
          errorId={errorId} disabled={disabled} onChange={(durationSeconds) => updatePlan({ durationSeconds })} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{copy[`${mode}Hint`]}</p>
      {first && stages && <Stages stages={stages} repeat={mode === 'repeat'} errorId={errorId} disabled={disabled} onChange={changeStages} />}
      <div className="divide-y rounded-lg border bg-card">
        <div className="flex items-center justify-between gap-4 px-3 py-2.5">
          <div className="space-y-1">
            <Label className="leading-snug" htmlFor={`${id}-continue`}>{flowEditor.continueOnCallFailure}</Label>
            <p className="text-xs text-muted-foreground" id={`${id}-continue-hint`}>{flowEditor.continueOnCallFailureHint}</p>
          </div>
          <Switch id={`${id}-continue`} aria-describedby={`${id}-continue-hint`}
            checked={data.continueOnCallFailure === true} disabled={disabled}
            onCheckedChange={(checked) => onUpdate({ continueOnCallFailure: checked })} />
        </div>
        <div>
          <Button className="w-full justify-start gap-2 px-3" type="button" variant="ghost"
            aria-expanded={showStop} aria-controls={`${id}-stop`} onClick={() => setShowStop(!showStop)}>
            <ShieldCheck className="text-muted-foreground" />{copy.stop}
            <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{activeLimits || copy.off}</span>
            <ChevronDown className={showStop ? 'rotate-180' : ''} />
          </Button>
          <div className="space-y-3 px-3 pt-1 pb-3" id={`${id}-stop`} hidden={!showStop}>
            <p className="text-xs leading-relaxed text-muted-foreground">{copy.stopHint}</p>
            <div className="grid grid-cols-2 gap-3 @xl/pool:grid-cols-3 @4xl/pool:grid-cols-5">
              {stopFields.map((field) => (
                <NumberField key={field} field={field} unit={units[field]} value={plan?.[field]}
                  errorId={errorId} disabled={disabled} onChange={(value) => updatePlan({ [field]: value })} />
              ))}
            </div>
            {!data.continueOnCallFailure && (plan?.maxFailures ?? 0) > 1 && <p className="text-xs text-muted-foreground">{copy.failureHint}</p>}
          </div>
        </div>
      </div>
      {issue && <p className="text-xs text-destructive" id={errorId} role="alert">{issue}</p>}
    </section>
  );
}
