import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { LoaderCircle, Network, Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { openRunLog } from '@/features/logs/store/run-log-store';
import { usePbxInstances } from '@/features/settings/store/app-settings-store';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import { CheckPbxConnection } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { useRegistrationHealth } from './register-monitor';
import { connection, usePhone } from './phone-session';
import { callSummary, mediaIssue } from './operator-health';
import { RegistrarStatus } from './registrar-panel';

export function OperatorOverview() {
  const ko = useI18n().locale === 'ko';
  const profiles = usePbxInstances();
  const [selected, select] = useState('');
  const profile = profiles.find((p) => p.id === selected) ?? profiles[0];
  const probe = useQuery(
    {
      queryKey: ['options', connection(profile)],
      enabled: false,
      queryFn: () => CheckPbxConnection(connection(profile)),
    },
    queryClient,
  );
  const registrations = useRegistrationHealth();
  const registrars = usePhone((state) => state.registrars);
  const logs = useExecutionStore((s) => s.callMessages);
  const runId = useExecutionStore((s) => s.logRunId);
  const traffic = useExecutionStore((s) => s.rtpTraffic);
  const quality = useExecutionStore((s) => s.rtpByCall);
  const running = useExecutionStore((s) => s.status === 'running');
  const calls = useMemo(() => callSummary(logs), [logs]);
  const issues = Object.values(traffic).filter(mediaIssue);
  const registered = registrations.filter((row) => row.status === 'registered').length;
  const certs = registrations.flatMap((row) => (row.certificateExpiresAt == null ? [] : [row.certificateExpiresAt]));
  const mos = Object.values(quality).flatMap((points) => {
    const value = points.at(-1)?.mos;
    return value == null ? [] : [value];
  });
  const tiles = [
    ['REGISTER', registrations.length ? `${registered}/${registrations.length}` : '—'],
    [
      ko ? '발신 응답률' : 'Answer rate',
      calls.attempts ? `${((calls.answered * 100) / calls.attempts).toFixed(1)}%` : '—',
    ],
    [ko ? '평균 연결' : 'Mean setup', calls.mean != null ? `${Math.round(calls.mean)} ms` : '—'],
    [
      ko ? '송신 중 수신 없음' : 'TX without RX',
      Object.values(traffic).some((t) => t.monitored) ? String(issues.length) : '—',
    ],
    [ko ? '최저 MOS' : 'Lowest MOS', mos.length ? Math.min(...mos).toFixed(2) : '—'],
    [
      ko ? '인증서 만료' : 'Certificate expiry',
      certs.length ? new Date(Math.min(...certs)).toLocaleDateString() : '—',
    ],
  ];
  return (
    <section className="operator-panel min-w-0 space-y-3 p-3.5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <h2 className="operator-section-title mr-auto inline-flex items-center gap-2">
          <Network aria-hidden className="size-4 text-[var(--accent-text)]" />
          {ko ? 'PBX 연결 확인' : 'PBX reachability'}
        </h2>
        <SelectField size="sm" className="max-w-56 text-xs" aria-label="PBX" value={profile.id} onValueChange={select}>
          {profiles.map((p) => (
            <SelectOption key={p.id} value={p.id}>
              {p.name} · {p.transport} {p.host}:{p.port}
            </SelectOption>
          ))}
        </SelectField>
        <Button variant="outline" size="sm" disabled={probe.isFetching} onClick={() => void probe.refetch()}>
          {probe.isFetching && <LoaderCircle aria-hidden className="animate-spin" />}
          OPTIONS
        </Button>
        <Button asChild size="sm" variant="secondary">
          <Link to="/flow/phone">
            <Phone aria-hidden />
            {ko ? '소프트폰 열기' : 'Open softphone'}
          </Link>
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-muted-foreground">
        <p>
          {ko
            ? 'OPTIONS는 SIP 응답만 확인합니다. 등록과 통화 결과는 아래 실행 기록에서 확인하세요.'
            : 'OPTIONS checks for a SIP response only. Registration and call results come from the run below.'}
        </p>
        {probe.isError ? (
          <span role="alert" className="text-destructive">{ko ? '조회 실패' : 'Probe failed'}</span>
        ) : (
          probe.data && (
            <span role="status" className="font-mono text-foreground">
              OPTIONS · {probe.data.status === 'responded' ? `SIP ${probe.data.code}` : probe.data.status} ·{' '}
              {new Date(probe.dataUpdatedAt).toLocaleTimeString()}
            </span>
          )
        )}
      </div>
      {Object.entries(registrars).map(([id, line]) => (
        <Link
          key={id}
          to="/flow/phone"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted/60 px-2.5 py-2 text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <strong>{id}</strong>
          {[line.primary, line.secondary].map(
            (item) =>
              item && (
                <span key={item.role} className="inline-flex flex-wrap items-center gap-1.5">
                  {item.policy === 'independent' ? (item.role === 'primary' ? 'PBX 1' : 'PBX 2') : item.role === 'primary' ? (ko ? '주 PBX' : 'Primary') : 'DR'}
                  <span className="break-all font-mono text-muted-foreground">{item.host}:{item.port}</span>
                  <RegistrarStatus event={item} />
                  {item.active && <strong className="text-[var(--accent-text)]">{ko ? '발신' : 'Outbound'}</strong>}
                </span>
              ),
          )}
        </Link>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground">
        <p>
          {running ? (ko ? '실행 중' : 'Live') : ko ? '최근 실행' : 'Last run'} ·{' '}
          {ko ? '화면에 수집된 전체 단말 기준 · — 미측정' : 'All captured endpoints · — not measured'}
        </p>
        {runId && (
          <Button variant="link" size="xs" onClick={() => openRunLog({ runId })}>
            {ko ? '해당 실행 로그' : 'Open run log'}
          </Button>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-3 @min-[40rem]/dashboard:grid-cols-3 @min-[66rem]/dashboard:grid-cols-6">
        {tiles.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className={`mt-0.5 text-base font-semibold tabular-nums ${value === '—' ? 'text-muted-foreground' : ''}`}>{value}</dd>
          </div>
        ))}
      </dl>
      {runId && issues.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {issues.map((t) => (
            <Button
              size="sm"
              variant="outline"
              key={`${t.instanceId}:${t.sipCallId}`}
              onClick={() => openRunLog({ runId, sipCallId: t.sipCallId })}
            >
              {t.instanceLabel || t.instanceId} · {ko ? 'RTP 수신 확인' : 'Inspect RX'}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
