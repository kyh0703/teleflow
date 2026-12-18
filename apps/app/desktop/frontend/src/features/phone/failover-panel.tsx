import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft, Radio, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { trafficKey } from '@/features/execution/lib/rtp-traffic';
import { openRunLog } from '@/features/logs/store/run-log-store';
import type { PbxInstanceSettings } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import { CheckPbxConnection } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { connection, usePhone, type Line } from './phone-session';
import { checkContinuity } from './operator-health';

interface Props {
  profiles: PbxInstanceSettings[];
  primary?: PbxInstanceSettings;
  active?: PbxInstanceSettings;
  canSwitch: boolean;
  onSwitch: (profile: PbxInstanceSettings) => void;
}
type Call = { id: string; call: string; received: number };
type Stage = {
  profile: PbxInstanceSettings;
  started: number;
  registered?: number;
  connected?: number;
  runId?: string;
  error?: boolean;
};
type Trial = {
  primary: PbxInstanceSettings;
  backup: PbxInstanceSettings;
  start: number;
  baseRun?: string;
  baseline: Call[];
  outage?: number;
  recovery?: number;
  lost: string[];
  survived: string[];
  stages: Stage[];
};
const talking = (line?: Line) => line?.phase === 'connected' || line?.phase === 'held';
const interval = (start: number, end?: number) => (end == null ? '—' : `${((end - start) / 1000).toFixed(2)} s`);
const address = (p: PbxInstanceSettings) => `${p.transport} ${p.host}:${p.port}${p.wsPath || ''}`;

export function FailoverPanel({ profiles, primary, active, canSwitch, onSwitch }: Props) {
  const ko = useI18n().locale === 'ko';
  const [backupId, setBackup] = useState('');
  const [trial, setTrial] = useState<Trial>();
  const [watch, setWatch] = useState(false);
  const lines = usePhone((s) => s.lines);
  const tracks = useExecutionStore((s) => s.rtpTraffic);
  const runId = useExecutionStore((s) => s.logRunId);
  const failed = useExecutionStore((s) => s.status === 'failed');
  const backups = profiles.filter((p) => p.id !== primary?.id && primary && address(p) !== address(primary));
  const backup = backups.find((p) => p.id === backupId) ?? backups[0];
  const probe = useQuery({
    queryKey: ['failover', trial?.start],
    enabled: !!trial && watch,
    refetchInterval: 5000,
    gcTime: 0,
    queryFn: async () => {
      const check = async (p: PbxInstanceSettings) => {
        const result = await CheckPbxConnection(connection(p));
        return { ...result, at: Date.now() };
      };
      const [main, standby] = await Promise.all([check(trial!.primary), check(trial!.backup)]);
      return { main, standby };
    },
  });
  const main = probe.data?.main;
  const stage = trial?.stages.at(-1);
  function capture() {
    return Object.values(lines)
      .filter(talking)
      .map((l) => ({
        id: l.instanceId,
        call: l.sipCallId,
        received: tracks[trafficKey(l.instanceId, l.sipCallId)]?.received ?? 0,
      }));
  }
  useEffect(() => {
    if (!watch || !trial || !main || main.at < trial.start) return;
    if (!trial.outage && ['timeout', 'network', 'dns', 'tls'].includes(main.status)) {
      setTrial({ ...trial, outage: main.at, baseline: active?.id === trial.primary.id ? capture() : trial.baseline });
    } else if (trial.outage && !trial.recovery && main.status === 'responded' && main.at > trial.outage) {
      setTrial({ ...trial, recovery: main.at });
    }
  }, [main, watch]);
  useEffect(() => {
    if (!watch || !trial || trial.stages.length || !active) return;
    if (!trial.outage) {
      const baseline = capture();
      if (baseline.some((item) => !trial.baseline.some((old) => old.id === item.id && old.call === item.call)))
        setTrial({ ...trial, baseline });
      return;
    }
    const lost = [...trial.lost],
      survived = [...trial.survived];
    for (const item of trial.baseline) {
      const line = lines[item.id];
      const result = checkContinuity(
        item.call,
        talking(line) ? line?.sipCallId : undefined,
        item.received,
        tracks[trafficKey(item.id, item.call)]?.received ?? 0,
      );
      if (result === 'lost' && !lost.includes(item.id)) lost.push(item.id);
      if (result === 'media' && !survived.includes(item.id)) survived.push(item.id);
    }
    if (lost.length !== trial.lost.length || survived.length !== trial.survived.length)
      setTrial({ ...trial, lost, survived });
  }, [trial, active, watch, lines, tracks]);
  useEffect(() => {
    if (!watch || !trial || !stage || stage.connected || stage.error) return;
    const same = active?.id === stage.profile.id;
    const registered =
      same && !stage.registered && Object.values(lines).some((line) => line.phase === 'ready' || talking(line));
    const connected = same && Object.values(lines).some((line) => line.phase === 'connected');
    if (!registered && !connected && !failed) return;
    const now = Date.now();
    const next: Stage = {
      ...stage,
      registered: registered ? now : stage.registered,
      connected: connected ? now : undefined,
      runId: same ? runId : stage.runId,
      error: failed,
    };
    setTrial({ ...trial, stages: [...trial.stages.slice(0, -1), next] });
  }, [active, lines, runId, failed, stage, watch]);
  function switchTo(profile: PbxInstanceSettings) {
    if (!trial || !canSwitch) return;
    setTrial({ ...trial, stages: [...trial.stages, { profile, started: Date.now() }] });
    onSwitch(profile);
  }
  const start = () => {
    if (!active || !backup || primary?.id !== active.id) return;
    setTrial({
      primary: active,
      backup,
      start: Date.now(),
      baseRun: runId,
      baseline: capture(),
      lost: [],
      survived: [],
      stages: [],
    });
    setWatch(true);
  };
  return (
    <section className="@container/failover space-y-3.5 p-3.5 text-sm">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="operator-section-title mr-auto">{ko ? 'PBX 이중화 검증' : 'PBX failover test'}</h2>
        {watch && (
          <Button size="sm" variant="outline" onClick={() => setWatch(false)}>
            <Square aria-hidden />
            {ko ? '검증 중지' : 'Stop verification'}
          </Button>
        )}
      </header>
      <p className="max-w-3xl text-xs leading-5 text-muted-foreground">
        {ko
          ? '검증 중 두 서버에 5초마다 OPTIONS를 보냅니다. 장애를 일으키거나 자동 발신하지 않습니다. 소프트폰 화면을 떠나면 점검이 끝납니다.'
          : 'Verification sends OPTIONS to both servers every 5 seconds. It never induces an outage or places a call. Leaving the softphone stops the probes.'}
      </p>
      {!watch && (
        <div className="space-y-3 rounded-lg border p-3">
          <div className="grid gap-3 @min-[32rem]/failover:grid-cols-2">
            <div className="min-w-0 space-y-1 text-xs">
              <h3 className="font-medium">{ko ? '주 PBX' : 'Primary'}</h3>
              <p className="break-all font-mono leading-5 text-muted-foreground">
                {primary ? address(primary) : '—'}
              </p>
            </div>
            <label className="grid min-w-0 gap-1 text-xs font-medium">
              {ko ? '보조 PBX' : 'Secondary'}
              <SelectField size="sm" value={backup?.id ?? ''} disabled={!backup} onValueChange={setBackup}
                aria-label={ko ? '보조 PBX' : 'Secondary'}>
                {!backup && <SelectOption value="">{ko ? '선택할 서버 없음' : 'No secondary available'}</SelectOption>}
                {backups.map((p) => (
                  <SelectOption key={p.id} value={p.id}>
                    {p.name} · {address(p)}
                  </SelectOption>
                ))}
              </SelectField>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <Button size="sm" disabled={!backup || !active || active.id !== primary?.id} onClick={start}>
              <Radio aria-hidden />
              {ko ? '검증 시작' : 'Start verification'}
            </Button>
            {!backup ? (
              <p className="text-xs text-muted-foreground">
                {ko ? '서로 다른 PBX 주소를 두 개 설정하세요.' : 'Configure two different PBX endpoints.'}
              </p>
            ) : (!active || active.id !== primary?.id) && (
              <p className="text-xs text-muted-foreground">
                {ko ? '먼저 주 PBX에 단말을 등록하세요.' : 'Register on the primary first.'}
              </p>
            )}
          </div>
        </div>
      )}
      {trial && (
        <>
          <div className="grid gap-2.5 @min-[30rem]/failover:grid-cols-2">
            {[trial.primary, trial.backup].map((p, i) => {
              const result = i ? probe.data?.standby : main;
              return (
                <div
                  key={p.id}
                  className={`min-w-0 space-y-2 rounded-lg border p-3 ${active?.id === p.id ? 'border-primary/40 bg-accent/45' : ''}`}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="break-all font-semibold">
                      {i ? (ko ? '보조 PBX' : 'Secondary') : ko ? '주 PBX' : 'Primary'} · {p.name}
                    </h3>
                    {active?.id === p.id && (
                      <span className="text-xs font-semibold text-[var(--accent-text)]">{ko ? '현재 PBX' : 'Current PBX'}</span>
                    )}
                  </div>
                  <p className="break-all font-mono text-xs text-muted-foreground">{address(p)}</p>
                  <p className="font-mono text-xs">
                    OPTIONS · {result ? `${result.code || result.status} · ${new Date(result.at).toLocaleTimeString()}` : '—'}
                  </p>
                  {watch && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canSwitch || active?.id === p.id}
                      onClick={() => switchTo(p)}
                    >
                      <ArrowRightLeft aria-hidden />
                      {ko ? '이 PBX로 재등록' : 'Re-register here'}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
          {probe.isError && (
            <p role="alert" className="text-destructive">
              {ko ? 'OPTIONS 점검을 실행하지 못했습니다.' : 'Could not run OPTIONS probes.'}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3 border-y py-3">
            <div>
              <dt className="text-xs text-muted-foreground">{ko ? '주 서버 무응답 감지' : 'Primary probe failure'}</dt>
              <dd className="mt-1 font-mono">{trial.outage ? new Date(trial.outage).toLocaleTimeString() : '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{ko ? '응답 복구' : 'Response recovery'}</dt>
              <dd className="mt-1 font-mono">{trial.outage ? interval(trial.outage, trial.recovery) : '—'}</dd>
            </div>
          </dl>
          {trial.baseline.map((item) => (
            <div key={item.id} className="break-all text-xs font-medium">
              {item.id} ·{' '}
              {trial.survived.includes(item.id)
                ? ko
                  ? '동일 통화 RTP 수신 확인'
                  : 'Same-call RTP observed'
                : trial.lost.includes(item.id) || (!active && failed)
                  ? ko
                    ? '연결 종료'
                    : 'Disconnected'
                  : ko
                    ? '유지 여부 미확인'
                    : 'Continuity unverified'}
            </div>
          ))}
          {trial.baseRun && (
            <Button size="sm" variant="link" onClick={() => openRunLog({ runId: trial.baseRun })}>
              {ko ? '기존 통화 로그' : 'Original call log'}
            </Button>
          )}
          {watch && (
            <p className="text-xs leading-5 text-muted-foreground">
              {ko
                ? '기존 통화가 끝나면 재등록할 서버를 선택하세요. 현재 등록을 해제하고 같은 내선과 인증 정보로 등록합니다. 등록 후 새 통화를 걸어 연결 시간을 측정하세요. 자동 발신은 하지 않습니다.'
                : 'After calls finish, select a server to unregister here and register there with the same accounts. Place a new call to measure recovery. No automatic calls.'}
            </p>
          )}
          <ol className="divide-y">
            {trial.stages.map((item) => (
              <li className="flex flex-wrap items-center gap-3 py-2" key={item.started}>
                <b>{item.profile.name}</b>
                <span>REGISTER · {interval(item.started, item.registered)}</span>
                <span>
                  {ko ? '새 통화 연결' : 'New call'} · {interval(item.started, item.connected)}
                </span>
                {trial.outage && trial.outage <= item.started && (
                  <span>
                    {ko ? '장애 감지부터 연결까지' : 'Outage to answer'} · {interval(trial.outage, item.connected)}
                  </span>
                )}
                {item.error && <span className="text-destructive">{ko ? '실패' : 'Failed'}</span>}
                {item.runId && (
                  <Button size="xs" variant="link" onClick={() => openRunLog({ runId: item.runId })}>
                    {ko ? '실행 로그' : 'Run log'}
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
