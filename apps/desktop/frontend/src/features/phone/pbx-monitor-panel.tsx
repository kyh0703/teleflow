import { Activity } from 'lucide-react';
import { Disclosure } from '@/components/ui/disclosure';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { usePhone } from './phone-session';

export function PbxMonitorPanel({ hideEmpty = false }: { hideEmpty?: boolean }) {
  const probes = usePhone(s => s.probes);
  const enabled = usePhone(s => s.options?.monitorEnabled);
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const rows = Object.entries(probes);
  if (!rows.length && hideEmpty) return null;
  const labels = ko ? { ok: '정상', warning: '주의', failed: '장애', recovered: '복구' }
    : { ok: 'Healthy', warning: 'Warning', failed: 'Failed', recovered: 'Recovered' };
  const time = (at: number) => new Date(at).toLocaleTimeString(locale, { hour12: false });
  return <section className="@container/probes space-y-3 p-4" aria-label={ko ? 'OPTIONS 감시' : 'OPTIONS monitoring'}>
    <h2 className="operator-section-title flex items-center gap-2"><Activity className="size-4 text-[var(--accent-text)]" />OPTIONS</h2>
    {!rows.length && <p className="text-sm text-muted-foreground">{enabled ? (ko ? '첫 감시 응답 대기 중' : 'Waiting for the first probe') : (ko ? '모니터링이 꺼져 있습니다. 등록 전에 모니터링 · 세션에서 켜세요.' : 'Monitoring is off. Enable it before registering.')}</p>}
    {rows.map(([key, history]) => {
      const latest = history[0];
      return <Disclosure key={key} className="rounded-xl border bg-card p-3 text-xs tabular-nums" title={
        <span className="grid min-w-0 flex-1 items-center gap-2 @min-[35rem]/probes:grid-cols-[minmax(0,1fr)_auto_auto]">
          <span className="min-w-0"><strong className="block break-all">{latest.instanceId}</strong><span className="font-mono break-all text-muted-foreground">{latest.host}:{latest.port} · {latest.interval}s</span></span>
          <span className="font-mono">{latest.code ? `SIP ${latest.code} · ${latest.rttMs} ms` : (ko ? '응답 없음' : 'No response')} · {time(latest.timestamp)}</span>
          <span className={cn('font-semibold', latest.status === 'failed' ? 'text-destructive' : latest.status === 'warning' ? 'text-[var(--flow-event-ink)]' : 'text-[var(--flow-success-text)]')}>
            {labels[latest.status]} · {ko ? '연속 실패' : 'Failures'} {latest.failures}/{latest.limit}
          </span>
        </span>
      }>
        <ol className="mt-3 max-h-48 divide-y overflow-auto border-t">
          {history.map(item => <li key={item.timestamp} className="flex flex-wrap gap-3 py-2">
            <time>{time(item.timestamp)}</time><span>{labels[item.status]}</span>
            <span className="ml-auto font-mono">{item.code ? `SIP ${item.code} · ${item.rttMs} ms` : (ko ? '응답 없음' : 'No response')}</span>
          </li>)}
        </ol>
      </Disclosure>;
    })}
  </section>;
}
