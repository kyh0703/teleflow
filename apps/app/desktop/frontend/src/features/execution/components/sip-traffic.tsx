import { ArrowDownLeft, ArrowUpRight, ChartBar, MessagesSquare, Network } from 'lucide-react';
import { redactSip } from '@/features/execution/lib/redact-sip';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { Traffic } from './sip-traffic-model';

const sentTone = 'text-[var(--accent-text)]';
const receivedTone = 'text-[var(--flow-success-text)]';

export function TrafficSummary({ traffic }: { traffic: Traffic }) {
  const { messages: { monitor: copy } } = useI18n();
  const readings = [
    { label: copy.traffic, value: traffic.total, icon: MessagesSquare },
    { label: copy.sent, value: traffic.volume.sent, icon: ArrowUpRight, tone: sentTone },
    { label: copy.received, value: traffic.volume.received, icon: ArrowDownLeft, tone: receivedTone },
    { label: copy.callIds, value: traffic.callIds, icon: Network },
  ];
  return (
    <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      {readings.map(({ label, value, icon: Icon, tone }) => (
        <div key={label} className="flex items-center gap-1.5">
          <dt className={cn('flex items-center gap-1 text-muted-foreground', tone)}>
            <Icon aria-hidden className="size-3.5" />{label}
          </dt>
          <dd className="text-[13px] font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DirectionHeaders() {
  const { messages: { monitor: copy } } = useI18n();
  return (
    <>
      <th className={cn('w-11 text-right @min-[35rem]/monitor:w-14', sentTone)} scope="col" title={copy.sent}>TX</th>
      <th className={cn('w-14 pr-4 text-right @min-[35rem]/monitor:w-18', receivedTone)} scope="col" title={copy.received}>RX</th>
    </>
  );
}

export function SignalDistribution({ traffic }: { traffic: Traffic }) {
  const { messages: { monitor: copy } } = useI18n();
  return (
    <section className="operator-panel min-w-0 overflow-hidden" aria-label={copy.distribution}>
      <h2 className="operator-section-title flex items-center gap-2 px-4 py-2.5">
        <ChartBar aria-hidden="true" className="size-4 text-muted-foreground" />{copy.distribution}
      </h2>
      <div className="max-h-80 overflow-y-auto">
        <table className="w-full table-fixed text-left" aria-label={copy.distribution}>
          <thead className="sticky top-0 bg-muted text-xs text-muted-foreground [&_th]:h-9 [&_th]:font-semibold">
            <tr><th className="px-4" scope="col">{copy.signal}</th><DirectionHeaders /></tr>
          </thead>
          <tbody className="divide-y">
            {traffic.distribution.map(([name, { sent, received }]) => (
              <tr key={name} className="hover:bg-muted/50">
                <th scope="row" className="py-2 pl-4 text-left font-mono font-medium">
                  <div className="flex items-center gap-2">
                    <span className="w-24 max-w-3/5 truncate" title={redactSip(name)}>{redactSip(name) || copy.unknown}</span>
                    <span aria-hidden="true" className="flex h-2 flex-1 overflow-hidden rounded-sm bg-muted">
                      <span className="bg-primary" style={{ width: `${sent * 100 / traffic.peak}%` }} />
                      <span className="bg-[var(--flow-success)]" style={{ width: `${received * 100 / traffic.peak}%` }} />
                    </span>
                  </div>
                </th>
                <td className="text-right">{sent}</td><td className="pr-4 text-right">{received}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
