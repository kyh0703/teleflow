import { useMutation } from '@tanstack/react-query';
import { Pause, Play, Square } from 'lucide-react';
import type { Node } from '@xyflow/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getPoolRole } from '@/features/scenario/builder/types/scenario';
import { defaultCallExpectations } from '@/features/scenario/builder/lib/call-expectations';
import { getPbxPort } from '@/features/settings/pbx-profile';
import { redactSip } from '@/features/execution/lib/redact-sip';
import type { PoolLoadSample } from '@/features/execution/components/pool-load-monitor';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import type { DeskGroup } from './live-desk-model';
import type { RunSpec } from './session';

export function isolateRole(spec: RunSpec, id: string): RunSpec {
  const { nodes, edges } = spec.flow;
  const root = nodes.find(n => n.id === id);
  if (!root || !getPoolRole(root.type, root.data)) throw new Error('Invalid pool');
  const children = new Map<string, string[]>();
  for (const edge of edges) {
    const list = children.get(edge.source);
    if (list) list.push(edge.target);
    else children.set(edge.source, [edge.target]);
  }
  const ids = new Set([id]);
  for (const source of ids) for (const target of children.get(source) ?? []) ids.add(target);
  const selected = nodes.filter(n => ids.has(n.id));
  return {
    name: `${spec.name} · ${root.data.poolRole} ${root.data.startDn}–${root.data.endDn}`,
    flow: { nodes: selected, edges: edges.filter(e => ids.has(e.source)) },
    checks: ['REGISTER=200', ...defaultCallExpectations(selected).split('\n')],
  };
}

export function RoleReview({ node, onChange, onSolo, bound, destination }: {
  node: Node;
  bound?: boolean;
  destination?: unknown;
  onChange: (manual: boolean) => void;
  onSolo?: () => void;
}) {
  const ko = useI18n().locale === 'ko';
  const { data } = node;
  const incoming = data.poolRole === 'uas';
  const label = `${incoming ? 'UAS' : 'UAC'} ${data.startDn}–${data.endDn}`;
  return <section className="grid min-w-0 items-center gap-x-4 gap-y-1.5 rounded-xl border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_13rem]">
    <div className="flex flex-wrap items-center gap-2 sm:col-span-full">
      <Badge variant="secondary" className={incoming ? 'bg-[var(--flow-command)] text-[var(--flow-command-ink)]' : 'bg-[var(--flow-phone)] text-[var(--flow-phone-ink)]'}>{incoming ? 'UAS' : 'UAC'}</Badge>
      <strong className="font-mono text-sm">{String(data.startDn)}{data.endDn !== data.startDn && `–${data.endDn}`}{!incoming && !!destination && ` → ${destination}`}</strong>
      {onSolo && <Button type="button" size="sm" variant="outline" className="ml-auto text-xs" onClick={onSolo}>{ko ? '이 그룹만 선택' : 'Select only this group'}</Button>}
    </div>
    <div className="min-w-0 space-y-1">
      {bound && <p className="break-words text-[13px] font-medium">{String(data.label)} · {data.dnAccounts ? 'CSV' : data.authPassword ? (ko ? '공통 인증' : 'Shared credentials') : (ko ? '인증 없음' : 'No credentials')}</p>}
      <p className="break-all font-mono text-xs text-muted-foreground">{String(data.pbxHost)}:{getPbxPort(String(data.pbxPort ?? ''), String(data.pbxTransport ?? 'UDP'))} · {String(data.pbxTransport ?? 'UDP')}</p>
    </div>
    <Select value={data.startPaused ? 'manual' : 'auto'} onValueChange={v => onChange(v === 'manual')}>
      <SelectTrigger aria-label={`${label} · ${ko ? '시작 조건' : 'Start condition'}`} className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">{incoming ? (ko ? '등록 후 자동 수신' : 'Listen after registration') : (ko ? '전체 등록 후 자동 발신' : 'Dial after all registrations')}</SelectItem>
        <SelectItem value="manual">{ko ? '등록 후 수동 시작' : 'Register and wait for start'}</SelectItem>
      </SelectContent>
    </Select>
    {!bound && !data.dnAccounts && !data.authPassword && <Input name={`secret-${node.id}`} type="password" autoComplete="new-password" aria-label={`${label} · ${ko ? '공통 비밀번호' : 'Shared password'}`} placeholder={ko ? '공통 비밀번호 · 인증 시에만 입력' : 'Shared password if required'} />}
    <p className="text-xs leading-5 text-muted-foreground sm:col-span-full">{incoming
      ? ko ? '발신 종료 후에도 수신 대기' : 'Keeps listening after dialing ends'
      : `${data.cps} CPS · ${ko ? '동시' : 'Concurrent'} ${data.concurrencyCall} · ${ko ? '최대' : 'Max'} ${data.maxCall}`}</p>
  </section>;
}

export function RoleControl({ group, sample, active, onControl, compact }: {
  compact?: boolean;
  group: DeskGroup;
  sample?: PoolLoadSample;
  active: boolean;
  onControl: (id: string, command: string, value: number) => Promise<void>;
}) {
  const ko = useI18n().locale === 'ko';
  const incoming = group.role === 'uas';
  const action = useMutation({ mutationFn: (command: string) => onControl(group.id, command, 0) }, queryClient);
  const done = sample?.final || (!incoming && sample?.notStarted === 0);
  const draining = sample?.draining || (done && !sample?.final);
  const ready = active && sample && !done && !draining && !action.isPending;
  const label = `${group.role?.toUpperCase()} ${group.startDn}–${group.endDn}`;
  const status = sample?.final ? (ko ? '종료' : 'Finished') : draining ? (ko ? '통화 정리 중' : 'Draining') : !sample ? (ko ? '등록 대기' : 'Registering') : sample.paused ? (ko ? '시작 대기' : 'Paused') : incoming ? (ko ? '수신 중' : 'Listening') : (ko ? '발신 중' : 'Dialing');
  const controls = <>
    <Badge variant="secondary">{status}</Badge>
    {active && !done && !draining && <div className="ml-auto flex items-center gap-1.5">
      <Button size="sm" variant={sample?.paused ? 'default' : 'outline'} disabled={!ready} onClick={() => action.mutate(sample?.paused ? 'resume' : 'pause')}>
        {sample?.paused ? <><Play />{ko ? '시작' : 'Start'}</> : <><Pause />{ko ? '일시 정지' : 'Pause'}</>}
      </Button>
      <Button size="sm" variant="outline" disabled={!ready} onClick={() => action.mutate('drain')}><Square />{ko ? '통화 후 종료' : 'Drain'}</Button>
    </div>}
    {action.isError && <p role="alert" className="basis-full text-xs text-destructive">{redactSip(action.error.message)}</p>}
  </>;
  if (compact) return controls;
  return <section aria-label={label} className="operator-panel flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 p-3">
    <strong className="font-mono text-sm">{label}</strong>
    {group.label && <span className="max-w-48 truncate text-sm">{group.label}</span>}
    <span className="text-xs tabular-nums">{ko ? '진행' : 'Active'} {sample?.active ?? '—'} · {ko ? '완료' : 'Completed'} {sample?.succeeded ?? '—'} · {ko ? '실패' : 'Failed'} {sample ? sample.failed + (sample.timedOut ?? 0) : '—'}</span>
    {controls}
  </section>;
}
