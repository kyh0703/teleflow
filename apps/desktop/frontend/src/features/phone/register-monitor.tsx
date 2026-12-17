import { useEffect, useMemo, useState } from 'react';
import { Server, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { useQueries } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { usePhone } from './phone-session';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import {
  useAppLocale,
  usePbxInstances,
  type PbxInstanceSettings,
} from '@/features/settings/store/app-settings-store';
import { getPbxPort, getPbxProfileLabel, getPbxSecuritySettings } from '@/features/settings/pbx-profile';
import { CheckPbxCertificate } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { registrationSnapshot, type RegistrationHealth } from './registration-health';
import { registrationMessages } from './registration-messages';

function profileKey(profile: PbxInstanceSettings) {
  return JSON.stringify([
    profile.host,
    profile.port,
    profile.transport,
    profile.tlsServerName,
    profile.tlsCaFile,
    profile.tlsCertFile,
    profile.tlsKeyFile,
    profile.natBindIp,
  ]);
}

function useRegistrationObservations() {
  const logs = useExecutionStore((state) => state.registerMessages);
  const instances = useExecutionStore((state) => state.instanceStates);
  const profiles = usePbxInstances();
  const phone = usePhone((state) => state.profile);
  const checks = useQueries(
    {
      queries: profiles.map((profile) => ({
        queryKey: ['certificate', profile.id, profileKey(profile)],
        enabled: false,
        queryFn: () =>
          CheckPbxCertificate({
            host: profile.host.trim(),
            port: Number(getPbxPort(profile.port, profile.transport)),
            transport: profile.transport,
            ...getPbxSecuritySettings(profile.transport, profile),
            natBindIp: profile.natBindIp,
          }),
      })),
    },
    queryClient,
  );
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!logs.length && !Object.keys(instances).length && !profiles.length) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [logs.length, instances, profiles.length]);
  const observations = useMemo(() => registrationSnapshot(logs, instances, -Infinity), [logs, instances]);
  const rows = useMemo(
    () =>
      observations.map((row) => {
        const index = profiles.findIndex(
          (item) =>
            item.transport === row.transport?.toUpperCase() &&
            (row.endpoint
              ? `${item.host}:${item.port}` === row.endpoint
              : phone
                ? phone.id === item.id && profileKey(phone) === profileKey(item)
                : item.id === row.pbxId),
        );
        const result = checks[index];
        const certificateExpiresAt =
          result?.isSuccess && result.data.status === 'verified' ? result.data.certificateExpiresAt : undefined;
        const status =
          row.status === 'registered' && row.expiresAt != null && row.expiresAt <= now ? 'expired' : row.status;
        return status === row.status && certificateExpiresAt == null ? row : { ...row, status, certificateExpiresAt };
      }),
    [observations, profiles, checks, now, phone],
  );
  return { rows, now, profiles, checks };
}

export function useRegistrationHealth(): RegistrationHealth[] {
  const { rows } = useRegistrationObservations();
  return useMemo(
    () =>
      rows.map(({ instanceId, label, status, expiresAt, certificateExpiresAt }) => ({
        instanceId,
        label,
        status,
        expiresAt,
        certificateExpiresAt,
      })),
    [rows],
  );
}

export function RegisterMonitor() {
  const locale = useAppLocale();
  const ko = locale === 'ko';
  const copy = registrationMessages[locale];
  const { rows, now, profiles, checks } = useRegistrationObservations();
  const selected = usePhone((state) => state.selected);
  const orderedRows = selected && rows.length > 1
    ? rows.toSorted((a, b) => Number(b.instanceId === selected) - Number(a.instanceId === selected))
    : rows;
  const secureProfiles = profiles.filter((profile) => profile.transport === 'TLS' || profile.transport === 'WSS');
  let registered = 0;
  let warnings = 0;
  for (const row of rows) {
    if (row.status === 'registered') registered++;
    if (row.status === 'failed' || row.status === 'expired') warnings++;
  }
  return (
    <section aria-label={copy.title} className="@container/register min-h-0 flex-1 overflow-auto p-3.5 text-sm">
      <header className="mb-3 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="operator-section-title mr-auto">{copy.title}</h2>
          {rows.length > 0 && (
            <span className="text-xs font-medium tabular-nums">{copy.registered} {registered}/{rows.length}</span>
          )}
          {warnings > 0 && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
              <TriangleAlert aria-hidden className="size-3.5" />
              {ko ? `실패·만료 ${warnings}건` : `Failed or expired · ${warnings}`}
            </span>
          )}
        </div>
        <p className="text-xs leading-5 text-muted-foreground">{copy.evidence}</p>
      </header>
      {!rows.length ? (
        <p className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-4 text-xs text-muted-foreground">
          <Server aria-hidden className="size-4 shrink-0" />
          {ko
            ? '단말을 등록하면 응답과 만료 시간이 표시됩니다.'
            : 'Register a line to see its response and negotiated expiry.'}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border text-xs tabular-nums">
          {orderedRows.map((row) => {
            const warning = row.status === 'failed' || row.status === 'expired';
            return (
              <li
                key={`${row.instanceId}:${row.dn}:${row.endpoint ?? ''}`}
                className={`grid min-w-0 gap-3 p-3 @min-[20rem]/register:grid-cols-2 @min-[39rem]/register:grid-cols-[1fr_1fr_1.9fr] ${row.instanceId === selected ? 'bg-muted/45' : ''}`}
              >
                <div className="min-w-0 break-words">
                  <h3 className="mb-1.5 text-muted-foreground">{copy.phone}</h3>
                  <div className="font-semibold">{row.label}</div>
                  {row.endpoint && <div className="break-all font-mono text-muted-foreground">{row.endpoint}</div>}
                  <div className="font-mono">
                    DN {row.dn || '—'} {row.transport}
                  </div>
                  <div
                    className={
                      warning
                        ? 'mt-1 font-medium text-destructive'
                        : row.status === 'registered'
                          ? 'mt-1 font-medium text-[var(--flow-success-text)]'
                          : 'mt-1 text-muted-foreground'
                    }
                  >
                    {copy[row.status]}
                  </div>
                  <div className="mt-1 text-muted-foreground">{row.registrar ? copy.registrar : copy.client}</div>
                  {row.renewing && <div className="mt-1">{copy.renewing}</div>}
                  {row.challenge != null && (
                    <div className="mt-1 text-[var(--flow-event-ink)]">
                      {row.challenge} · {copy.challenge}
                    </div>
                  )}
                </div>
                <div className="min-w-0 font-mono">
                  <h3 className="mb-1.5 font-sans text-muted-foreground">{copy.expiry}</h3>
                  {row.negotiatedExpires == null ? (
                    <span className="font-sans text-muted-foreground">{copy.unknown}</span>
                  ) : (
                    <div>{row.negotiatedExpires} {copy.seconds}</div>
                  )}
                  {row.expiresAt != null && (
                    <>
                      <div className={`my-0.5 text-sm font-semibold ${row.expiresAt <= now ? 'text-destructive' : ''}`}>
                        {Math.max(0, Math.ceil((row.expiresAt - now) / 1000))} {copy.seconds}
                        <span className="ml-1 font-sans text-xs font-normal">{ko ? '남음' : 'left'}</span>
                      </div>
                      <time className="text-muted-foreground" dateTime={new Date(row.expiresAt).toISOString()}>
                        {new Date(row.expiresAt).toLocaleTimeString(locale)}
                      </time>
                    </>
                  )}
                  {row.retryAt != null && (
                    <div className="mt-2 font-sans text-muted-foreground">
                      {copy.retryAfter}: {new Date(row.retryAt).toLocaleTimeString(locale)}
                    </div>
                  )}
                </div>
                <div className="min-w-0 @min-[20rem]/register:col-span-2 @min-[39rem]/register:col-span-1">
                  <h3 className="mb-1.5 text-muted-foreground">{copy.activity}</h3>
                  <dl className="grid grid-cols-1 gap-x-3 gap-y-1 @min-[19rem]/register:grid-cols-2">
                    {(
                      [
                        'attempts',
                        'retries',
                        'retransmissions',
                        'challenges',
                        'errors',
                        'renewals',
                        'recoveries',
                        'contactChanges',
                      ] as const
                    ).map((metric) => (
                      <div key={metric} className="flex justify-between gap-1">
                        <dt className="text-muted-foreground">{copy[metric]}</dt>
                        <dd className={metric === 'errors' && row.errors > 0 ? 'font-semibold text-destructive' : 'font-mono'}>
                          {row[metric]}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {row.recoveryMs != null && (
                    <p className="mt-1">
                      {copy.recovered}: {(row.recoveryMs / 1000).toFixed(1)} {copy.seconds}
                    </p>
                  )}
                  {row.contactCount > 0 && (
                    <Disclosure className="mt-2" triggerClassName="font-medium text-[var(--accent-text)]"
                      title={`${copy.contacts}: ${row.contactCount}`}>
                      <ul className="mt-1 break-all font-mono text-muted-foreground">
                        {row.contacts.map((contact, index) => (
                          <li key={index}>{contact}</li>
                        ))}
                      </ul>
                    </Disclosure>
                  )}
                  {row.duplicateContacts > 0 && (
                    <p className="mt-1 font-medium text-[var(--flow-event-ink)]">
                      {copy.duplicateContacts}: {row.duplicateContacts}
                    </p>
                  )}
                  <Disclosure className="mt-2" triggerClassName="font-medium text-[var(--accent-text)]" title={copy.history}>
                    <ol className="mt-1 max-h-48 overflow-auto text-muted-foreground">
                      {row.history.toReversed().map((item, index) => (
                        <li key={index} className="flex flex-wrap gap-x-2 py-0.5">
                          <time>{new Date(item.at).toLocaleTimeString(locale)}</time>
                          <span>
                            {item.kind === 'registered'
                              ? copy.registeredEvent
                              : item.kind === 'removed'
                                ? copy.removedEvent
                                : copy[item.kind]}
                          </span>
                          {item.code != null && <span className="font-mono">{item.code}</span>}
                          {item.expires != null && <span>{item.expires} {copy.seconds}</span>}
                        </li>
                      ))}
                    </ol>
                  </Disclosure>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {secureProfiles.length > 0 && (
        <section aria-label={copy.certificates} className="mt-4 border-t pt-3">
          <h3 className="operator-section-title">{copy.certificates}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{copy.certificateHint}</p>
          <ul className="mt-1 divide-y">
            {secureProfiles.map((profile) => {
              const result = checks[profiles.indexOf(profile)];
              const check = result.isError
                ? { status: 'error', certificateExpiresAt: undefined, checkedAt: undefined }
                : result.data;
              const expiry = check?.status === 'verified' ? check.certificateExpiresAt : undefined;
              const expired = expiry != null && expiry <= now;
              const warning = expiry != null && expiry - now <= 30 * 86400000;
              return (
                <li key={profile.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0 space-y-1">
                    <p className="break-all font-medium">
                      {getPbxProfileLabel(profile)} · {profile.transport}
                    </p>
                    {expiry != null ? (
                      <>
                        <p className="flex items-center gap-1 text-xs">
                          <ShieldCheck aria-hidden="true" className="size-3.5" />
                          {copy.verified}
                        </p>
                        <p className="text-xs">
                          {copy.certificateExpiry}:{' '}
                          <time dateTime={new Date(expiry).toISOString()}>
                            {new Date(expiry).toLocaleString(locale)}
                          </time>
                        </p>
                        {warning && (
                          <p role="status" className="flex items-center gap-1 text-xs font-medium text-destructive">
                            <TriangleAlert aria-hidden="true" className="size-3.5" />
                            {expired ? copy.certificateExpired : copy.certificateWarning}
                          </p>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {check?.status
                          ? check.status === 'license' ||
                            check.status === 'invalid' ||
                            check.status === 'tls' ||
                            check.status === 'timeout' ||
                            check.status === 'dns' ||
                            check.status === 'network'
                            ? copy[check.status]
                            : copy.certificateFailure
                          : copy.certificateUnknown}
                      </p>
                    )}
                    {check?.checkedAt != null && check.checkedAt > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {copy.checked}: {new Date(check.checkedAt).toLocaleString(locale)}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={result.isFetching}
                    onClick={() => void result.refetch()}
                  >
                    {result.isFetching ? copy.checking : copy.check}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
