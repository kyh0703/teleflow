import { ArrowLeft, ArrowRight, ArrowLeftRight, CircleAlert, Info, PhoneIncoming, PhoneOutgoing, Workflow } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { Call } from '../../../bindings/teleflow/internal/app/pcapimport/models';

const panel = 'operator-panel min-w-0 overflow-hidden';
const callerColor = 'text-[var(--flow-phone-ink)]';
const receiverColor = 'text-[var(--flow-command-ink)]';

interface CapturedCallProps {
  call: Call;
  number: number;
  audio?: ReactNode;
  onShowFlow: () => void;
}

function CapturedCall({ call, number, audio, onShowFlow }: CapturedCallProps) {
  const { messages: { pcapImport: copy }, locale } = useI18n();
  return (
    <section className={panel} aria-label={copy.captured}>
      <header className="space-y-2 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="operator-section-title">{copy.captured} #{number}</h2>
          <span className="mr-auto rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium">{call.transport}</span>
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={onShowFlow}>
            <ArrowLeftRight aria-hidden="true" />{copy.callFlow}
          </Button>
        </div>
        <p className="select-text font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">Call-ID: {call.callId}</p>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
          <div className={callerColor}>
            <div className="flex items-center gap-1.5 font-semibold"><PhoneOutgoing aria-hidden="true" className="size-3.5" />{copy.caller}</div>
            <code className="select-text text-xs [overflow-wrap:anywhere]">{call.caller || '—'}</code>
          </div>
          <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
          <div className={cn(receiverColor, 'text-right')}>
            <div className="flex items-center justify-end gap-1.5 font-semibold">{copy.receiver}<PhoneIncoming aria-hidden="true" className="size-3.5" /></div>
            <code className="select-text text-xs [overflow-wrap:anywhere]">{call.receiver || '—'}</code>
          </div>
        </div>
      </header>
      <dl className="flex flex-wrap justify-between gap-x-3 gap-y-1.5 border-y bg-muted/40 px-3 py-2 text-xs [&_dd]:mt-0.5 [&_dd]:font-semibold [&_dd]:tabular-nums [&_dt]:text-muted-foreground">
        <div><dt>{copy.duration}</dt><dd>{(call.durationMs / 1000).toFixed(3)} s</dd></div>
        <div><dt>{copy.messages}</dt><dd>{(call.signals.length + call.duplicates).toLocaleString(locale)}</dd></div>
        <div><dt>{copy.duplicates}</dt><dd>{call.duplicates.toLocaleString(locale)}</dd></div>
        <div><dt>{copy.rtp}</dt><dd>{call.rtpPackets.toLocaleString(locale)}</dd></div>
      </dl>
      {audio}
      <div className="max-h-[clamp(14rem,100dvh-27rem,34rem)] overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" tabIndex={0}>
        <table aria-label={copy.messages} className="w-full text-left text-xs whitespace-nowrap">
          <thead className="sticky top-0 bg-card text-muted-foreground shadow-xs [&_th]:px-2 [&_th]:py-2 [&_th]:font-medium">
            <tr><th className="pl-4!">{copy.time}</th><th>{copy.sender}</th><th>{copy.message}</th><th className="pr-4! text-right">CSeq</th></tr>
          </thead>
          <tbody className="divide-y divide-border/60 [&_td]:px-2 [&_td]:py-1.5">
            {call.signals.map(({ atMs, caller, method, code, cseq }, index) => (
              <tr key={index} className="hover:bg-muted/60">
                <td className="pl-4! font-mono text-muted-foreground">{(atMs / 1000).toFixed(3)}</td>
                <td>{caller ? (
                  <span className={cn('inline-flex items-center gap-1', callerColor)}>{copy.caller}<ArrowRight className="size-3.5" aria-hidden="true" /></span>
                ) : (
                  <span className={cn('inline-flex items-center gap-1', receiverColor)}><ArrowLeft className="size-3.5" aria-hidden="true" />{copy.receiver}</span>
                )}</td>
                <td className="font-mono font-medium">
                  {code > 0 ? (
                    <><span className={code >= 300 ? 'text-destructive' : code >= 200 ? 'text-[var(--flow-success-text)]' : 'text-muted-foreground'}>{code}</span> ({method})</>
                  ) : method}
                </td>
                <td className="pr-4! text-right font-mono text-muted-foreground">{cseq}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ScenarioActions({ call }: { call: Call }) {
  const { messages: { pcapImport: copy } } = useI18n();
  return (
    <>
      <header className="flex items-center gap-2 p-3">
        <Workflow aria-hidden="true" className="size-4 text-[var(--accent-text)]" />
        <h2 className="operator-section-title">{copy.actions}</h2>
      </header>
      <ol className="max-h-44 space-y-1 overflow-y-auto border-y bg-muted/30 px-3 py-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        tabIndex={0} aria-label={copy.actions}>
        <li className="flex items-center gap-2.5">
          <span className={cn('w-20 rounded-md bg-[var(--flow-phone)] px-2 py-1 text-center text-xs font-medium', callerColor)}>{copy.caller}</span>
          <span className="font-medium">{copy.action.invite}</span><code className="text-xs text-muted-foreground">INVITE</code>
        </li>
        {call.steps.map(({ caller, kind, code }, index) => (
          <li key={index} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className={cn('w-20 shrink-0 rounded-md px-2 py-1 text-center text-xs font-medium',
              caller ? 'bg-[var(--flow-phone)] text-[var(--flow-phone-ink)]' : 'bg-[var(--flow-command)] text-[var(--flow-command-ink)]')}>
              {caller ? copy.caller : copy.receiver}
            </span>
            <span className="font-medium">{copy.action[kind as keyof typeof copy.action]}</span>
            {code > 0 && <code className="text-xs text-muted-foreground">{code}</code>}
            {kind === 'cancel' && <p className="basis-full pt-1 text-xs leading-5 text-muted-foreground">{copy.cancelCheck}</p>}
          </li>
        ))}
      </ol>
    </>
  );
}

export function PcapCallPreview({ children, ...props }: CapturedCallProps & { children: ReactNode }) {
  const { call } = props;
  const { messages: { pcapImport: copy } } = useI18n();
  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-3 @min-[55rem]/pcap:grid-cols-[minmax(0,1fr)_15rem] @min-[60rem]/pcap:grid-cols-[minmax(0,1fr)_17rem] @min-[67rem]/pcap:grid-cols-[minmax(0,1fr)_19rem] @min-[75rem]/pcap:grid-cols-[minmax(0,1fr)_21rem]">
      <CapturedCall {...props} />
      <section className={panel}>
        {call.blocked ? (
          <div className="space-y-2 bg-[var(--flow-failure-bg)] p-3">
            <h2 className="flex items-start gap-2 text-sm font-semibold text-destructive">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{copy.cannotCreate}
            </h2>
            <p className="leading-5">{copy.blocked[call.blocked as keyof typeof copy.blocked]}</p>
          </div>
        ) : <ScenarioActions call={call} />}
        {call.warnings.length > 0 && (
          <div className="space-y-1.5 border-b p-3 text-xs">
            <h3 className="flex items-center gap-1.5 font-semibold text-[var(--flow-event-ink)]"><Info className="size-3.5" aria-hidden="true" />{copy.changes}</h3>
            <ul className="list-disc space-y-1 pl-4 leading-4 text-muted-foreground">
              {call.warnings.map((warning) => <li key={warning}>{copy.warning[warning as keyof typeof copy.warning]}</li>)}
            </ul>
          </div>
        )}
        {!call.blocked && children}
      </section>
    </div>
  );
}
