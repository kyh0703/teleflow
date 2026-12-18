import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, History, Minus, PencilLine, Plus, RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { cn } from '@/lib/utils';
import { useScenarioApi, type ScenarioListItem } from '../hooks/use-scenario-api';
import { HistoryError, historyLimit, readScenarioHistory, type Revision, type ScenarioHistory } from '../scenario-history';

type Change = { kind: 'added' | 'removed' | 'changed'; title: string; fields: { label: string; from: string; to: string }[] };
const fieldNames: Record<string, [string, string]> = {
  timeout: ['대기 시간', 'Timeout'], label: ['이름', 'Name'], position: ['위치', 'Position'], type: ['유형', 'Type'],
  command: ['명령', 'Command'], event: ['이벤트', 'Event'], poolRole: ['역할', 'Role'], template: ['템플릿', 'Template'],
  startPaused: ['수동 시작', 'Manual start'], disabled: ['비활성화', 'Disabled'], editorNote: ['메모', 'Note'],
  editorPinned: ['위치 고정', 'Position locked'], number: ['대상 번호', 'Number'], matchMode: ['발신자 필터', 'Caller filter'],
  dn: ['내 번호', 'DN'], startDn: ['시작 DN', 'First DN'], endDn: ['마지막 DN', 'Last DN'], register: ['등록', 'Register'],
  pbxTransport: ['전송 방식', 'Transport'], pbxHost: ['PBX 주소', 'PBX host'], pbxPort: ['PBX 포트', 'PBX port'],
  codecs: ['코덱', 'Codecs'], responseCode: ['응답 코드', 'Response code'], measureRtp: ['RTP 측정', 'Measure RTP'],
  recordAudio: ['녹취', 'Record audio'], builtinAudio: ['기본 음원', 'Built-in audio'], playbackMode: ['재생 방식', 'Playback'],
  branch: ['연결', 'Branch'], loadPlan: ['부하 계획', 'Load plan'], maxCall: ['총 통화 수', 'Max calls'],
  concurrencyCall: ['동시 통화', 'Concurrent calls'], cps: ['CPS', 'CPS'],
};

function compareFlows(current: Revision['flow'], selected: Revision['flow'], ko: boolean) {
  function value(key: string, item: unknown): string {
    if (item == null || item === '') return '—';
    if (typeof item === 'boolean') return item ? (ko ? '예' : 'Yes') : (ko ? '아니요' : 'No');
    if (key === 'timeout' || key.endsWith('Ms')) return `${item} ms`;
    if (Array.isArray(item)) return item.map(part => value('', part)).join(' · ');
    if (typeof item === 'object') return Object.entries(item).map(([k, v]) => `${k}: ${value(k, v)}`).join(', ');
    return String(item);
  }
  function index(flow: Revision['flow']) {
    const entries = new Map<string, { title: string; data: Record<string, unknown> }>();
    for (const { id, type, position, data } of flow.nodes) {
      const role = data.poolRole === 'uas' ? 'UAS' : data.poolRole === 'uac' ? 'UAC' : '';
      const name = role || data.command || data.event || type;
      const title = data.label && data.label !== name ? `${name} · ${data.label}` : String(name);
      entries.set(`node:${id}`, { title, data: { type, ...data, position: `${position.x}, ${position.y}` } });
    }
    for (const edge of flow.edges) {
      const failure = edge.sourceHandle === 'failure' || edge.data?.branchType === 'failure';
      const branch = failure ? (ko ? '실패 시' : 'Failure') : (ko ? '성공 시' : 'Success');
      const title = `${entries.get(`node:${edge.source}`)?.title} → ${entries.get(`node:${edge.target}`)?.title}`;
      entries.set(`edge:${edge.id}`, { title, data: { branch, condition: edge.data?.condition } });
    }
    return entries;
  }
  const before = index(current);
  const after = index(selected);
  const changes: Change[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(id);
    const next = after.get(id);
    const fields: Change['fields'] = [];
    const keys = old && next ? new Set([...Object.keys(old.data), ...Object.keys(next.data)])
      : ['branch', 'number', 'dn', 'timeout', 'responseCode'];
    for (const key of keys) {
      const a = old?.data[key];
      const b = next?.data[key];
      if (a === b || JSON.stringify(a) === JSON.stringify(b)) continue;
      const label = fieldNames[key]?.[ko ? 0 : 1] ?? key.replace(/[A-Z]/g, char => ` ${char.toLowerCase()}`);
      fields.push({ label, from: value(key, a), to: value(key, b) });
    }
    if (!old || !next || fields.length) changes.push({
      title: next?.title ?? old!.title, kind: !old ? 'added' : !next ? 'removed' : 'changed', fields,
    });
  }
  return changes;
}

function FlowChanges({ changes, ko }: { changes: Change[]; ko: boolean }) {
  const styles = {
    added: { Icon: Plus, label: ko ? '추가' : 'Added', color: 'text-[var(--flow-success-text)]' },
    removed: { Icon: Minus, label: ko ? '삭제' : 'Removed', color: 'text-destructive' },
    changed: { Icon: PencilLine, label: ko ? '변경' : 'Changed', color: 'text-[var(--accent-text)]' },
  };
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const { kind } of changes) counts[kind]++;
  return <>
    <div className="flex flex-wrap gap-x-4 gap-y-1 py-3 text-xs font-medium tabular-nums">
      {(['added', 'removed', 'changed'] as const).map(kind => {
        const { Icon, color, label } = styles[kind];
        return <span key={kind} className={cn('inline-flex items-center gap-1', color)}><Icon aria-hidden className="size-3.5" />{label} {counts[kind]}</span>;
      })}
    </div>
    <ol className="divide-y border-t text-[13px]">
      {changes.map(({ kind, title, fields }, index) => {
        const { Icon, color, label } = styles[kind];
        return <li key={index} className="py-3">
          <h4 className="flex items-start gap-2 font-medium wrap-anywhere">
            <Icon className={cn('mt-0.5 size-4 shrink-0', color)} aria-hidden /><span className="sr-only">{label}:</span>{title}
          </h4>
          <dl className="ml-6 grid gap-1.5 text-xs leading-5 wrap-anywhere">
            {fields.map(({ label, from, to }, i) => <div key={i} className="mt-1 grid gap-1 sm:grid-cols-[minmax(6rem,1fr)_minmax(0,3fr)]">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 tabular-nums">
                <span className="text-muted-foreground">{from}</span><ArrowRight className="mt-1 size-3 text-muted-foreground" aria-hidden />
                <span className="font-medium text-[var(--accent-text)]">{to}</span>
              </dd>
            </div>)}
          </dl>
        </li>;
      })}
    </ol>
  </>;
}

interface HistoryProps {
  scenario: ScenarioListItem;
  blocked?: 'running' | 'saving';
  onClose: () => void;
  onRestored: (json: string) => void;
}

export function ScenarioHistoryDialog({ scenario, blocked, onClose, onRestored }: HistoryProps) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const { loadScenario, restoreScenario } = useScenarioApi();
  const [version, setVersion] = useState<number>();
  const [confirmation, setConfirmation] = useState<ScenarioHistory>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const query = useQuery({
    queryKey: ['scenario-history', scenario.id, blocked], gcTime: 0,
    queryFn: async () => {
      const saved = await loadScenario(scenario.id);
      if (saved.id !== scenario.id) throw new HistoryError('stale');
      return readScenarioHistory(scenario.id, saved);
    },
  }, queryClient);
  const confirming = !!confirmation && confirmation === query.data;
  const current = query.data?.versions[0];
  const selected = query.data?.versions.find(item => item.version === version) ?? query.data?.versions[1];
  const changes = useMemo(() => current && selected ? compareFlows(current.flow, selected.flow, ko) : [], [current, selected, ko]);
  const format = useMemo(() => new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
  }), [locale]);
  const canRestore = !!changes.length && !blocked && !saving && !query.isFetching && !query.isError && !error;

  async function restore() {
    if (!confirming || !selected || !canRestore) return;
    setSaving(true);
    try {
      const json = await restoreScenario(confirmation, selected.version);
      onRestored(json);
      toast.success(ko ? `v${selected.version}을 새 버전으로 복원했습니다.` : `Restored v${selected.version} as a new version.`);
    } catch (cause) {
      const reason = cause instanceof HistoryError ? cause.reason : undefined;
      setError(reason === 'stale' ? (ko ? '시나리오가 변경됐습니다. 새로고침 후 다시 비교하세요.' : 'The scenario changed. Refresh and compare again.')
        : reason === 'inputs' ? (ko ? '현재 인증 정보나 비공개 입력을 유지할 수 없어 복원하지 않았습니다. 단말과 대상을 확인하세요.' : 'Restore blocked to protect current private inputs. Check the endpoints and destinations.')
        : reason === 'storage' ? (ko ? '현재 버전을 보관하지 못했습니다. 로컬 저장 공간을 확인하세요.' : 'Cannot archive the current version. Check local storage.')
        : (ko ? '복원하지 못했습니다. 시나리오와 저장 공간을 확인하세요.' : 'Could not restore. Check the scenario and local storage.'));
      setConfirmation(undefined);
      setSaving(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="flex h-[min(40rem,90dvh)] max-w-[min(54rem,96vw)] flex-col gap-0 overflow-hidden rounded-2xl p-0">
      <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left">
        <DialogTitle className="flex items-center gap-2 text-base"><History className="size-4 text-[var(--accent-text)]" aria-hidden />{ko ? '버전 기록' : 'Version history'}</DialogTitle>
        <DialogDescription className="truncate" title={scenario.name}>{scenario.name}</DialogDescription>
      </DialogHeader>
      {query.isPending ? <p role="status" className="p-5 text-sm">{ko ? '기록을 불러오는 중…' : 'Loading history…'}</p>
        : current && <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] sm:grid-cols-[13rem_minmax(0,1fr)] sm:grid-rows-1">
          <aside className="flex gap-1 overflow-auto border-b bg-muted/40 p-2 sm:flex-col sm:border-r sm:border-b-0" aria-label={ko ? '저장된 버전' : 'Saved versions'}>
            {query.data?.versions.map(item => <Button key={item.version} size="custom" variant="ghost" disabled={item === current || confirming}
              aria-pressed={item === selected} onClick={() => setVersion(item.version)}
              className="grid min-w-36 shrink-0 justify-stretch gap-1 rounded-lg px-3 py-2 text-left text-[13px] enabled:cursor-pointer aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)] disabled:opacity-100">
              <span className="flex items-center gap-2 font-semibold tabular-nums">v{item.version}
                {item === current && <span className="text-xs font-medium text-muted-foreground">{ko ? '현재' : 'Current'}</span>}
                {item === selected && <Check className="ml-auto size-4" aria-hidden />}
              </span>
              {!!item.savedAt && <time className="text-xs font-normal text-muted-foreground tabular-nums" dateTime={new Date(item.savedAt).toISOString()}>{format.format(item.savedAt)}</time>}
              {item.restoredFrom && <span className="text-xs font-normal">{ko ? `v${item.restoredFrom}에서 복원` : `From v${item.restoredFrom}`}</span>}
            </Button>)}
          </aside>
          <section key={selected?.version} className="min-h-0 overflow-y-auto px-5 py-4" aria-live="polite">
            {selected ? <>
              <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">{ko ? '복원하면 바뀌는 내용' : 'Changes if restored'}
                <span className="ml-auto flex items-center gap-1 text-xs font-medium text-muted-foreground">v{current.version} <ArrowRight className="size-3" aria-hidden /> v{selected.version}</span>
              </h3>
              {changes.length ? <FlowChanges changes={changes} ko={ko} /> : <p className="pt-4 text-sm text-muted-foreground">{ko ? '현재 흐름과 같습니다.' : 'This matches the current flow.'}</p>}
            </> : <div className="grid h-full place-content-center justify-items-center gap-2 text-center text-sm">
              <History aria-hidden className="mb-1 size-6 text-muted-foreground" />
              <h3 className="font-semibold">{ko ? '이전 버전이 없습니다.' : 'No earlier versions'}</h3>
              <p className="text-muted-foreground">{ko ? '편집기에서 흐름을 변경하고 저장하면 비교할 수 있습니다.' : 'Save a change in the editor to compare versions.'}</p>
            </div>}
          </section>
        </div>}
      <footer className="mt-auto flex max-h-[45%] shrink-0 flex-wrap items-center justify-end gap-3 overflow-auto border-t px-5 py-4">
        {query.isError || error ? <>
          <p className="mr-auto flex-1 text-sm text-destructive" role="alert">{error || (ko ? '버전 기록을 읽지 못했습니다. 로컬 저장 공간을 확인하세요.' : 'Could not read version history. Check local storage.')}</p>
          <Button variant="outline" size="sm" onClick={() => { setVersion(undefined); setError(''); void query.refetch(); }}><RefreshCw />{ko ? '새로고침' : 'Refresh'}</Button>
        </> : blocked ? <p role="status" className="mr-auto text-sm text-muted-foreground">{blocked === 'running' ? (ko ? '실행을 중지한 뒤 복원하세요.' : 'Stop the run before restoring.') : (ko ? '편집 내용이 저장된 뒤 복원할 수 있습니다.' : 'Save pending edits before restoring.')}</p>
          : confirming && selected && current ? <>
            <p role="status" className="mr-auto flex-1 basis-64 text-sm">{ko ? `v${selected.version}을 새 버전으로 저장할까요? 현재 v${current.version}은 기록에 남습니다.` : `Save v${selected.version} as a new version? The current v${current.version} will remain in history.`}</p>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => setConfirmation(undefined)}>{ko ? '취소' : 'Cancel'}</Button>
            <Button size="sm" disabled={!canRestore} onClick={() => void restore()}>{saving ? (ko ? '복원 중…' : 'Restoring…') : (ko ? '새 버전으로 저장' : 'Save as new version')}</Button>
          </> : <>
            <p className="mr-auto flex-1 basis-64 text-xs leading-5 text-muted-foreground">{ko
              ? `이 기기의 작업공간에 최대 ${historyLimit}개 버전을 보관합니다. 인증 정보, PEM 경로, CSV, DTMF 숫자와 SIP 헤더는 기록하지 않습니다. 복원 후 누락된 값은 다시 입력하세요.`
              : `Up to ${historyLimit} versions in this workspace on this device. Credentials, PEM paths, CSV, DTMF digits and SIP headers are excluded. Re-enter missing values after restoring.`}</p>
            {selected && <Button size="sm" disabled={!canRestore} onClick={() => setConfirmation(query.data)}><RotateCcw />{ko ? '이 버전 복원' : 'Restore this version'}</Button>}
          </>}
      </footer>
    </DialogContent>
  </Dialog>;
}
