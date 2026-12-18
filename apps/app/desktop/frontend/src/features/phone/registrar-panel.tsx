import { useMutation } from '@tanstack/react-query';
import { ArrowRightLeft, Check, ChevronRight, Server } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useExecutionStore } from '@/features/execution/store/execution-store';
import { useI18n } from '@/lib/i18n/provider';
import { SelectPhoneRegistrar } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { usePhone } from './phone-session';
import { recoverySummary, type RegistrarEvent, type RegistrarLine } from './registrars';

const label = (event: RegistrarEvent, ko: boolean) => {
  const state = ko
    ? { pending: '등록 중', registered: '등록됨', failed: '사용 불가', standby: '대기' }
    : { pending: 'Registering', registered: 'Registered', failed: 'Unavailable', standby: 'Standby' };
  return state[event.status];
};
const roleName = (event: RegistrarEvent, ko: boolean) =>
  event.policy === 'independent' ? (event.role === 'primary' ? 'PBX 1' : 'PBX 2')
    : event.role === 'secondary' ? (ko ? '보조 PBX' : 'Secondary') : ko ? '주 PBX' : 'Primary';
export const policyLabel = (policy?: string) =>
  policy === 'independent' ? 'Independent' : policy === 'dual'
    ? 'Dual Registration'
    : policy === 'active-active'
      ? 'Active / Active'
      : policy === 'standby'
        ? 'Active / Standby'
        : 'Single';
const ms = (n?: number) =>
  n == null ? '—' : n === 0 ? '< 1 ms' : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(2)} s`;

export function RegistrarStatus({ event }: { event: RegistrarEvent }) {
  const ko = useI18n().locale === 'ko';
  const tone = event.status === 'failed'
    ? 'text-destructive'
    : event.status === 'registered'
      ? 'text-[var(--flow-success-text)]'
      : 'text-muted-foreground';
  return (
    <span className={`inline-flex items-center gap-1.5 font-medium ${tone}`}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {label(event, ko)}
    </span>
  );
}

export function RouteIndicator({ line, open }: { line: RegistrarLine; open: () => void }) {
  const ko = useI18n().locale === 'ko';
  return (
    <Button
      type="button"
      variant="outline"
      onClick={open}
      className="h-auto w-full justify-between gap-1 px-2.5 py-2 text-left text-xs whitespace-normal"
    >
      {[line.primary, line.secondary].map(
        (event) =>
          event && (
            <span key={event.role} className="grid min-w-0 flex-1 gap-0.5" title={`${event.host}:${event.port}`}>
              <span>
                {roleName(event, ko)}
                {event.active && <strong className="text-[var(--accent-text)]">{ko ? ' · 발신' : ' · Outbound'}</strong>}
              </span>
              <RegistrarStatus event={event} />
            </span>
          ),
      )}
      <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
    </Button>
  );
}

function RegistrarCard({ id, line }: { id: string; line: RegistrarLine }) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const messages = useExecutionStore((s) => s.callMessages);
  const traffic = useExecutionStore((s) => s.rtpTraffic);
  const running = useExecutionStore((s) => s.status === 'running');
  const route = useMutation({ mutationFn: async (secondary: boolean) => SelectPhoneRegistrar(id, secondary) });
  const summary = recoverySummary(line, messages, traffic);
  const latest = line.history.at(-1)!;
  const name = useExecutionStore((s) => s.registerMessages.find((m) => m.instanceId === id)?.instanceLabel) || id;
  return (
    <section className="min-w-0 space-y-2.5 border-t pt-3">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="operator-section-title break-all">{name}</h3>
        {name !== id && <span className="font-mono text-xs text-muted-foreground">DN {id}</span>}
        <span className="ml-auto text-xs text-muted-foreground">{policyLabel(latest.policy)}</span>
      </header>
      <div className="grid gap-2.5 @min-[31rem]/registrars:grid-cols-2">
        {[line.primary, line.secondary].map(
          (event) =>
            event && (
              <div
                key={event.role}
                className={`min-w-0 space-y-2 rounded-lg border p-3 ${event.active ? 'border-primary/40 bg-accent/45' : 'bg-muted/25'}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Server aria-hidden className="size-4 text-muted-foreground" />
                  <strong className="font-semibold">{roleName(event, ko)}</strong>
                  {event.active && (
                    <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)]">
                      <Check className="size-3" />
                      {ko ? '발신 경로' : 'Outbound'}
                    </span>
                  )}
                </div>
                <div className="break-all font-mono text-xs">
                  {event.host}:{event.port}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                  <RegistrarStatus event={event} />
                  {event.expires > 0 && (
                    <span className="font-mono text-muted-foreground">Expires {event.expires}s</span>
                  )}
                </div>
                {!event.active && event.status === 'registered' && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!running || route.isPending}
                    onClick={() => route.mutate(event.role === 'secondary')}
                  >
                    <ArrowRightLeft />
                    {ko ? '이 경로로 발신' : 'Use for new calls'}
                  </Button>
                )}
              </div>
            ),
        )}
      </div>
      {route.isError && (
        <p role="alert" className="text-destructive">
          {ko
            ? '전환할 수 없습니다. 등록 상태와 실행 모드를 확인하세요.'
            : 'Cannot switch. Check registration and run mode.'}
        </p>
      )}
      {summary && (
        <dl className="grid grid-cols-2 gap-3 border-t pt-3 @min-[44rem]/registrars:grid-cols-5">
          {[
            [ko ? '감지 → 보조 전환' : 'Detection → backup', ms(summary.switchMs)],
            [ko ? '감지 → 새 발신 응답' : 'Detection → new answer', ms(summary.answerMs)],
            [ko ? '주 서버 재등록' : 'Primary registered again', ms(summary.restoredMs)],
            [ko ? '주 서버로 발신 복귀' : 'Primary routing restored', ms(summary.returnMs)],
            [
              ko ? '기존 통화 RTP 재수신' : 'Existing calls with RX',
              summary.total ? `${summary.continued}/${summary.total}` : '—',
            ],
          ].map(([title, value]) => (
            <div key={title}>
              <dt className="text-xs text-muted-foreground">{title}</dt>
              <dd className="mt-1 font-mono font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <h4 className="text-xs font-medium text-muted-foreground">
        {ko ? '경로 이력' : 'Route history'} · {line.history.length}
      </h4>
      <ol className="max-h-48 divide-y overflow-auto text-xs">
        {line.history.toReversed().map((entry, index) => (
          <li key={index} className="flex flex-wrap gap-x-3 gap-y-1 py-2">
            <time className="font-mono text-muted-foreground">
              {new Date(entry.timestamp).toLocaleTimeString(locale, { hour12: false })}
            </time>
            <span>{roleName(entry, ko)}</span>
            <span>
              {label(entry, ko)} {entry.active && (ko ? '· 발신' : '· Outbound')}
            </span>
            <span className="break-all text-muted-foreground">{entry.reason}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
export function RegistrarPanel() {
  const ko = useI18n().locale === 'ko';
  const registrars = usePhone((s) => s.registrars);
  const selected = usePhone((s) => s.selected);
  const lines = Object.entries(registrars);
  if (selected) lines.sort(([a], [b]) => Number(b === selected) - Number(a === selected));
  return (
    <div className="@container/registrars space-y-3 p-3.5 text-sm">
      <h2 className="operator-section-title">{ko ? '등록 대상 · 발신 경로' : 'Registrars · outbound route'}</h2>
      <p className="max-w-3xl text-xs leading-5 text-muted-foreground">
        {ko
          ? '발신 서버 선택은 새 통화에만 적용됩니다. 기존 통화의 SIP와 RTP는 원래 경로를 유지합니다.'
          : 'Route changes affect new calls only. Existing dialogs and RTP stay on their original paths.'}
      </p>
      {lines.map(([id, line]) => (
        <RegistrarCard key={id} id={id} line={line} />
      ))}
    </div>
  );
}
