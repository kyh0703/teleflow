import { Clipboard, System } from '@wailsio/runtime';
import {
  Braces, Calculator, Check, CircleCheck, Copy, FileText, Info, RotateCcw, ShieldCheck, TriangleAlert,
} from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { analyzeSdp, type LineEnding, type SdpAnalysis } from './sdp-analysis';
import { SdpMedia } from './sdp-media';

const example = `SIP/2.0 200 OK
Via: SIP/2.0/UDP 192.0.2.20;branch=z9hG4bK-example
From: <sip:alice@example.com>;tag=origin
To: <sip:bob@example.com>;tag=answer
Call-ID: sample@example.com
CSeq: 1 INVITE
Contact: <sip:bob@192.0.2.10>
Content-Type: application/sdp
Content-Length: 230

v=0
o=- 42 1 IN IP4 192.0.2.10
s=TeleFlow
c=IN IP4 192.0.2.10
t=0 0
m=audio 49170 RTP/AVP 111 0 101
a=rtpmap:111 opus/48000/2
a=rtpmap:101 telephone-event/8000
m=video 51372 RTP/AVP 96
a=rtpmap:96 H264/90000
a=recvonly
`;

function HeaderCopy({ bytes, statusId }: { bytes: number | null; statusId: string }) {
  const { messages: { sdpTools: copy } } = useI18n();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const header = `Content-Length: ${bytes ?? '—'}`;

  async function copyHeader() {
    try {
      if (System.IsDesktop()) {
        await Clipboard.SetText(header);
      } else {
        await navigator.clipboard.writeText(header);
      }
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/40 px-3.5 py-2.5">
      <code className="font-mono text-[13px] font-medium tabular-nums select-all">{header}</code>
      <Button
        className="text-[13px]"
        type="button"
        size="sm"
        aria-live="polite"
        aria-describedby={statusId}
        disabled={bytes === null}
        onClick={copyHeader}
      >
        {state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {state === 'copied' ? copy.copied : copy.copy}
      </Button>
      {state === 'failed' && <p role="alert" className="w-full text-xs leading-5 text-destructive">{copy.copyFailed}</p>}
    </div>
  );
}

function LengthSummary({ analysis, statusId }: { analysis: SdpAnalysis; statusId: string }) {
  const { messages: { sdpTools: copy } } = useI18n();
  const { bytes, declared, status } = analysis;
  const difference = status === 'mismatch' && bytes !== null && declared !== null ? bytes - declared : 0;
  const warning = status === 'mismatch' || status === 'invalid' || status === 'incomplete';
  const Icon = warning || status === 'masked' ? TriangleAlert : status === 'match' ? CircleCheck : Info;
  return (
    <div role="status" aria-atomic="true" className="space-y-3 tabular-nums">
      <dl className="grid grid-cols-2 gap-3 text-xs text-muted-foreground">
        <div>
          <dt>{copy.calculated}</dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
            <strong className="text-2xl font-semibold tracking-tight text-[var(--accent-text)]">{bytes ?? '—'}</strong>
            <span>{copy.bytes}</span>
          </dd>
        </div>
        <div className="border-l pl-3">
          <dt>{copy.declared}</dt>
          <dd className="mt-1 text-lg leading-8 font-medium text-foreground [overflow-wrap:anywhere]">{declared === null ? '—' : `${declared} B`}</dd>
        </div>
      </dl>
      <div id={statusId} className={cn('flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs leading-5 [overflow-wrap:anywhere]',
        warning ? 'bg-[var(--flow-failure-bg)] text-destructive'
          : status === 'masked' ? 'bg-[var(--flow-event)]/40 text-[var(--flow-event-ink)]'
          : status === 'match' ? 'bg-[var(--flow-success-bg)] text-[var(--flow-success-text)]'
          : 'bg-muted/60 text-muted-foreground')}>
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div>
          <span className="font-medium">{copy.status[status]}</span>
          {difference !== 0 && <>
            <span className="ml-2 font-mono font-semibold">{difference > 0 ? '+' : ''}{difference} B</span>
            <p className="text-foreground">{copy.mismatchHint}</p>
          </>}
        </div>
      </div>
    </div>
  );
}

function LineEndings({ ending, onChange }: { ending: LineEnding; onChange: (ending: LineEnding) => void }) {
  const { messages: { sdpTools: copy } } = useI18n();
  const name = useId();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id={name} className="font-medium">{copy.lineEnding}</span>
        <RadioGroup name={name} aria-labelledby={name} aria-describedby={`${name}-hint`} className="flex gap-0 rounded-lg border bg-muted p-0.5"
          value={ending} onValueChange={value => onChange(value === 'LF' ? 'LF' : 'CRLF')}>
          {(['CRLF', 'LF'] as const).map((value) => (
            <label key={value} className="cursor-pointer">
              <RadioGroupItem className="peer sr-only" value={value} />
              <span className="block min-w-14 rounded-md px-2 py-1 text-center font-mono text-xs font-medium text-muted-foreground peer-data-[state=checked]:bg-card peer-data-[state=checked]:text-[var(--accent-text)] peer-data-[state=checked]:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-ring">
                {value}
              </span>
            </label>
          ))}
        </RadioGroup>
      </div>
      <p id={`${name}-hint`} className="text-xs leading-5 text-muted-foreground">{copy.lineHint}</p>
    </div>
  );
}

function detectLineEnding(text: string): LineEnding {
  const lastBreak = text.lastIndexOf('\n');
  return lastBreak >= 0 && text[lastBreak - 1] !== '\r' ? 'LF' : 'CRLF';
}

export function SdpWorkbench({ initialText = '' }: { initialText?: string }) {
  const { messages: { sdpTools: copy } } = useI18n();
  const inputId = useId();
  const statusId = `${inputId}-status`;
  const editor = useRef<HTMLTextAreaElement>(null);
  const [source, setSource] = useState(() => initialText.replace(/\r\n?/g, '\n'));
  const [ending, setEnding] = useState(() => detectLineEnding(initialText));
  const analysis = analyzeSdp(source, ending);
  const invalid = analysis.status === 'invalid' || analysis.status === 'incomplete';

  function loadExample() {
    setSource(example);
    setEnding('CRLF');
    editor.current?.focus();
  }

  function reset() {
    setSource('');
    setEnding('CRLF');
    editor.current?.focus();
  }

  return (
    <div className="operator-surface @container h-full min-h-0 min-w-0 overflow-y-auto text-[13px] text-foreground">
      <header className="operator-bar flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
        <div className="min-w-0 flex-[1_1_20rem]">
          <h1 className="text-base font-semibold tracking-tight">{copy.title}</h1>
          <p className="text-xs leading-5 text-muted-foreground">{copy.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" variant="outline" disabled={!!source} onClick={loadExample}>
            <FileText aria-hidden="true" />{copy.example}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={!source && ending === 'CRLF'} onClick={reset}>
            <RotateCcw aria-hidden="true" />{copy.reset}
          </Button>
        </div>
      </header>
      <div className="mx-auto flex max-w-[1440px] flex-col gap-3 p-3 @3xl:p-4">
        <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-[minmax(0,1.45fr)_minmax(21rem,1fr)]">
          <section className="operator-panel flex min-w-0 flex-col overflow-hidden">
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2">
              <label className="operator-section-title flex items-center gap-2" htmlFor={inputId}>
                <Braces className="size-4 text-[var(--accent-text)]" aria-hidden="true" />{copy.input}
              </label>
              {source && <Badge variant="secondary">{analysis.sip ? copy.sip : copy.body}</Badge>}
            </div>
            <Textarea
              ref={editor}
              className="field-sizing-fixed min-h-48 flex-1 resize-none rounded-none border-0 p-3.5 font-mono text-[13px] leading-5 shadow-none [overflow-wrap:anywhere] placeholder:font-sans focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:text-[13px] @3xl:min-h-64 dark:bg-transparent"
              id={inputId}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${inputId}-privacy ${statusId}` : `${inputId}-privacy`}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={copy.placeholder}
              value={source}
              onPaste={(event) => {
                const { selectionStart, selectionEnd, value } = event.currentTarget;
                if (selectionStart !== 0 || selectionEnd !== value.length) return;
                const text = event.clipboardData.getData('text/plain');
                if (text.includes('\n')) setEnding(detectLineEnding(text));
              }}
              onChange={(event) => setSource(event.currentTarget.value)}
            />
            <p id={`${inputId}-privacy`} className="flex items-center gap-2 border-t bg-muted/40 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
              <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-[var(--accent-text)]" />{copy.local}
            </p>
          </section>

          <section aria-label="Content-Length" className="operator-panel flex min-w-0 flex-col overflow-hidden">
            <h2 className="operator-section-title flex min-h-11 items-center gap-2 border-b px-3.5">
              <Calculator className="size-4 text-[var(--accent-text)]" aria-hidden="true" />Content-Length
            </h2>
            <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
              <LengthSummary analysis={analysis} statusId={statusId} />
              <div className="space-y-2 border-t pt-3">
                <LineEndings ending={ending} onChange={setEnding} />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">{copy.finalBreak}</span>
                  <span className="font-medium">{analysis.bytes === null ? '—' : analysis.endsWithNewline ? copy.included : copy.absent}</span>
                </div>
              </div>
            </div>
            <HeaderCopy key={analysis.bytes} bytes={analysis.bytes} statusId={statusId} />
          </section>
        </div>
        <SdpMedia analysis={analysis} />
      </div>
    </div>
  );
}
