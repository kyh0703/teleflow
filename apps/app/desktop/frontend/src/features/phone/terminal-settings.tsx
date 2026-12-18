import { useId } from 'react';
import { Activity } from 'lucide-react';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/lib/i18n/provider';
import { getPbxPort, getPbxProfileLabel } from '@/features/settings/pbx-profile';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { refreshMethods, terminalDefaults, terminalOptions, type TerminalOptions } from './terminal-options';

export function RegistrationTarget({ profiles, primary, value, onChange, disabled }: {
  profiles: readonly PbxInstanceSettings[];
  primary: PbxInstanceSettings;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const ko = useI18n().locale === 'ko';
  const id = useId();
  const choices = profiles.filter(p => p.id !== primary.id && p.host.trim());
  if (!choices.length && !value) return null;
  return <div className="grid min-w-0 gap-1">
    <Label className="text-xs" htmlFor={id}>{ko ? '추가 등록 대상' : 'Additional registrar'}</Label>
    <SelectField id={id} disabled={disabled} value={value} onValueChange={onChange}>
      <SelectOption value="">{ko ? '없음' : 'None'}</SelectOption>
      {value && !choices.some(p => p.id === value) && <SelectOption disabled value={value}>{ko ? '등록 대상 확인 필요' : 'Check registrar'}</SelectOption>}
      {choices.map(p => <SelectOption key={p.id} value={p.id}>{getPbxProfileLabel(p)} · {p.transport} {p.name && `${p.host}:${getPbxPort(p.port, p.transport)}`}</SelectOption>)}
    </SelectField>
    {value && <p className="text-xs leading-5 text-muted-foreground">{ko ? '같은 내선과 인증 정보로 두 서버에 등록합니다. 첫 번째 서버로 발신하며 자동 전환하지 않습니다.' : 'Both servers use the same extension and credentials. Calls use the first server unless you change the route.'}</p>}
  </div>;
}

export function TerminalSettings({ value, onChange, disabled }: {
  value: TerminalOptions;
  onChange: (patch: TerminalOptions) => void;
  disabled?: boolean;
}) {
  const ko = useI18n().locale === 'ko';
  const id = useId();
  const method = value.sessionRefreshMethod ?? terminalDefaults.sessionRefreshMethod;
  const enabled = value.monitorEnabled === true;
  const invalid = !terminalOptions.safeParse(value).success;
  function field(key: 'monitorIntervalSeconds' | 'monitorFailureLimit' | 'sessionRefreshIntervalSeconds', label: string, min: number, max: number) {
    const amount = value[key] ?? terminalDefaults[key];
    const error = !Number.isInteger(amount) || amount < min || amount > max;
    return <label className="grid min-w-0 gap-1 text-xs font-medium">{label}
      <Input type="number" className="tabular-nums" min={min} max={max} step={1} required aria-label={label}
        value={amount || ''} aria-invalid={error} onChange={e => onChange({ [key]: Number(e.target.value) })} />
      {error && <span className="text-destructive">{min}–{max}</span>}
    </label>;
  }
  return <Disclosure className="rounded-md bg-muted/40 ring-1 ring-inset ring-border" triggerClassName="min-h-9 px-3 py-1 text-xs font-semibold"
    title={<><Activity className="size-3.5" aria-hidden />{ko ? '모니터링 · 세션' : 'Monitoring & session'}
      <span className="ml-auto font-mono text-[11px] font-normal text-muted-foreground">{enabled ? `${value.monitorIntervalSeconds ?? 60}s` : 'OFF'} · {method === 'INVITE' ? 're-INVITE' : method}</span></>}
    defaultOpen={invalid}>
    <fieldset disabled={disabled} className="min-w-0 space-y-2 border-t p-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs" htmlFor={`${id}-monitor`}>{ko ? 'OPTIONS 모니터링' : 'OPTIONS monitoring'}</Label>
        <Switch id={`${id}-monitor`} checked={enabled} onCheckedChange={checked => onChange(checked ? { monitorEnabled: true } : { monitorEnabled: false, monitorIntervalSeconds: undefined, monitorFailureLimit: undefined })} />
      </div>
      {enabled && <div className="grid grid-cols-2 items-baseline gap-2">
        {field('monitorIntervalSeconds', ko ? '감시 주기(초)' : 'Probe interval (s)', 1, 86400)}
        {field('monitorFailureLimit', ko ? '연속 실패 한도' : 'Failure threshold', 1, 100)}
      </div>}
      <p className="text-xs leading-5 text-muted-foreground">{ko ? '발신 감시만 제어합니다. 수신 OPTIONS에는 항상 응답합니다.' : 'Controls outgoing probes only. Incoming OPTIONS are answered automatically.'}</p>
      <div className="grid gap-1 border-t pt-2">
        <Label className="text-xs" htmlFor={`${id}-refresh`}>{ko ? '세션 새로고침 방식' : 'Session refresh method'}</Label>
        <SelectField id={`${id}-refresh`} value={method} onValueChange={next => {
          const selected = refreshMethods.find(m => m === next);
          if (selected) onChange({ sessionRefreshMethod: selected, ...(selected === 'NONE' && { sessionRefreshIntervalSeconds: undefined }) });
        }}>
          {refreshMethods.map(m => <SelectOption key={m} value={m}>{m === 'INVITE' ? 're-INVITE' : m}</SelectOption>)}
        </SelectField>
      </div>
      {method !== 'NONE' && field('sessionRefreshIntervalSeconds', ko ? '세션 주기(초)' : 'Session interval (s)', 90, 86400)}
      {method !== 'NONE' && <p className="text-xs leading-5 text-muted-foreground">{method === 'OPTIONS'
        ? ko ? '통화 중 연결만 확인합니다. 세션 만료 시간은 연장하지 않습니다.' : 'Checks the dialog without extending session expiry.'
        : ko ? 'Session-Expires 제안값입니다. 실제 갱신 시점과 담당은 상대와 협상합니다.' : 'Proposed Session-Expires. Refresh timing and responsibility are negotiated.'}</p>}
    </fieldset>
  </Disclosure>;
}
