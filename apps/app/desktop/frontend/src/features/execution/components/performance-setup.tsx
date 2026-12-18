import { useState } from 'react';
import { Gauge, Server } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PoolPerformanceFields } from '@/features/scenario/builder/components/properties/pool-performance-fields';
import type { StartPoolNodeData } from '@/features/scenario/builder/types/scenario';
import { useI18n } from '@/lib/i18n/provider';
import type { ScheduleLoadProfile } from '../hooks/use-test-schedule';

export type UpdatePool = (id: string, patch: Partial<StartPoolNodeData>) => void;

export function PerformanceSetup({ pools, onUpdate, disabled }: {
  pools: ScheduleLoadProfile;
  onUpdate?: UpdatePool;
  disabled: boolean;
}) {
  const { locale, messages: { scenarioTest: copy } } = useI18n();
  const [id, setId] = useState('');
  const pool = pools.find(p => p.id === id) ?? pools[0];
  if (!pool) return null;
  return <section aria-label={copy.loadProfile} className="@container min-w-0 rounded-xl border bg-card p-4 shadow-sm">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><Gauge aria-hidden className="size-4 text-primary" />{copy.loadProfile}</h3>
      {pools.length > 1 ? <Select value={pool.id} onValueChange={setId}>
        <SelectTrigger aria-label={copy.pool} className="max-w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{pools.map(p => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}</SelectContent>
      </Select> : <span className="max-w-full truncate text-sm font-medium">{pool.label}</span>}
      {pool.endpoint && <p className="flex w-full min-w-0 items-center gap-2 font-mono text-xs text-muted-foreground"><Server aria-hidden className="size-3.5 shrink-0" /><span className="break-all">{pool.endpoint}</span></p>}
    </header>
    <PoolPerformanceFields key={pool.id} data={pool.settings ?? {cps: pool.cps, concurrencyCall: pool.concurrent, maxCall: pool.total}}
      disabled={disabled || !onUpdate} onUpdate={patch => onUpdate?.(pool.id, patch)} />
    <p className="mt-4 border-t pt-3 text-xs leading-5 text-muted-foreground">{locale === 'ko'
      ? '여기서 편집한 값은 시나리오에 저장됩니다. 실행 중 조정한 값은 이번 시험에만 적용됩니다.'
      : 'Setup edits are saved with the scenario. Live changes affect only the current run.'}</p>
  </section>;
}
