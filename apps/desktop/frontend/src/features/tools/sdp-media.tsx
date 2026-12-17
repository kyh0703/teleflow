import { AudioLines, Network, Radio, Video } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/lib/i18n/provider';
import type { SdpAnalysis } from './sdp-analysis';

const columns = [
  ['kind', 'w-[13%]'], ['port', 'w-[10%]'], ['protocol', 'w-[18%]'],
  ['connection', 'w-[18%]'], ['direction', 'w-[13%]'], ['payloads', 'w-[28%]'],
] as const;

function MediaCell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <td className="min-w-0 align-top leading-5 [overflow-wrap:anywhere] @4xl:px-3 @4xl:py-2.5">
      <span className="mb-1 block text-xs text-muted-foreground @4xl:hidden">{label}</span>
      {children}
    </td>
  );
}

export function SdpMedia({ analysis }: { analysis: SdpAnalysis }) {
  const { messages: { sdpTools: copy } } = useI18n();
  const { media } = analysis;
  return (
    <section aria-label={copy.media} className="operator-panel min-w-0 overflow-hidden">
      <h2 className="operator-section-title flex min-h-11 items-center gap-2 border-b px-3.5">
        <Radio className="size-4 text-[var(--accent-text)]" aria-hidden="true" />{copy.media}
        {!!media.length && <Badge className="tabular-nums" variant="secondary">{media.length}</Badge>}
      </h2>
      {media.length === 0 ? (
        <p className="px-3.5 py-4 text-xs leading-5 text-muted-foreground">
          {analysis.bytes === null ? copy.mediaHint : copy.noMedia}
        </p>
      ) : (
        <table aria-label={copy.media} className="block w-full text-left tabular-nums @4xl:table @4xl:table-fixed">
          <thead className="hidden border-b bg-muted/50 text-xs text-muted-foreground @4xl:table-header-group">
            <tr>
              {columns.map(([key, width]) => (
                <th key={key} scope="col" className={`${width} px-3 py-2 font-medium`}>{copy[key]}</th>
              ))}
            </tr>
          </thead>
          <tbody className="block divide-y @4xl:table-row-group">
            {media.map((stream, index) => {
              const Icon = stream.kind === 'audio' ? AudioLines : stream.kind === 'video' ? Video : Network;
              return (
                <tr key={index} className="grid grid-cols-2 gap-3 p-3.5 @lg:grid-cols-3 @4xl:table-row @4xl:hover:bg-muted/30">
                  <MediaCell label={copy.kind}>
                    <span className="flex items-center gap-2 font-medium">
                      <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--accent-text)]" />{stream.kind}
                    </span>
                  </MediaCell>
                  <MediaCell label={copy.port}>
                    <span className="font-mono">{stream.port}</span>
                    {/^0+(?:\/|$)/.test(stream.port) && <span className="block text-xs font-medium text-[var(--flow-event-ink)]">{copy.disabled}</span>}
                  </MediaCell>
                  <MediaCell label={copy.protocol}><code>{stream.protocol}</code></MediaCell>
                  <MediaCell label={copy.connection}><code>{stream.connection ?? '—'}</code></MediaCell>
                  <MediaCell label={copy.direction}><code>{stream.direction}</code></MediaCell>
                  <MediaCell label={copy.payloads}>
                    <div className="flex flex-wrap gap-x-3 gap-y-1.5 font-mono">
                      {stream.payloads.length === 0 && '—'}
                      {stream.payloads.map(({ format, codec }, position) => (
                        <span key={position} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                          <span className="rounded bg-muted px-1.5 text-xs leading-5 text-muted-foreground">{format}</span>
                          {codec ? <span>{codec}</span> : /\bRTP\//i.test(stream.protocol) && (
                            <span className="font-sans text-xs text-muted-foreground">{copy.unmapped}</span>
                          )}
                        </span>
                      ))}
                    </div>
                  </MediaCell>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
