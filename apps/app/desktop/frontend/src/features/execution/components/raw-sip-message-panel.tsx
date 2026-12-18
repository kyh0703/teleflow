import { ArrowDown, ArrowUp, GitCompareArrows, Maximize2, Minimize2, X } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogSurface, DialogTitle } from '@/components/ui/dialog';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import { redactSip } from '../lib/redact-sip';
import type { ActionLog } from '../types/execution';
import { formatTime, resolveRowLaneIds, type TimelineGroup } from './execution-timeline-model';
import { wireSummary } from '../lib/sip-wire';
import { PacketNotice, SipPacket, useSipPacket, type RawLoader } from './sip-packet';
import { SipSourceView } from './sip-source-view';
import type { AudioHistory } from './sip-codecs';

interface RawSipMessagePanelProps {
  group: TimelineGroup;
  index: number;
  sources?: ReadonlyMap<number, number>;
  audio?: AudioHistory;
  loadRawMessage?: RawLoader;
  onStep: (step: number) => void;
  onClose: () => void;
}

function pairedRow(index: number, sources?: ReadonlyMap<number, number>) {
  if (!sources) return;
  const previous = sources.get(index);
  if (previous !== undefined) return previous;
  for (const [target, source] of sources) if (source === index) return target;
}

function packetKey(log: ActionLog) {
  return String(log.sequence ?? log.id);
}

export function focusSipSearch(event: KeyboardEvent<HTMLElement>) {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f') return;
  const input = event.target instanceof HTMLInputElement && event.target.type === 'search'
    ? event.target : event.currentTarget.querySelector<HTMLInputElement>('input[type=search]');
  if (!input) return;
  event.preventDefault();
  event.stopPropagation();
  input.focus();
  input.select();
}

interface ComparisonProps {
  group: TimelineGroup;
  anchor: ActionLog;
  source: string;
  suggested?: ActionLog;
  loadRawMessage?: RawLoader;
}

function Comparison({ group, anchor, source, suggested, loadRawMessage }: ComparisonProps) {
  const { locale, messages: { consoleInspector: copy } } = useI18n();
  const [target, setTarget] = useState(() => suggested ? packetKey(suggested) : '');
  const choices = useMemo(() => {
    const lanes = new Map(group.lanes.map(lane => [lane.id, redactSip(lane.label)]));
    return group.rows.map((row, i) => {
      const { fromLaneId, toLaneId } = resolveRowLaneIds(row, group.lanes);
      const path = `${lanes.get(fromLaneId ?? '') ?? '?'} → ${lanes.get(toLaneId ?? '') ?? '?'}`;
      const { log } = row;
      const time = formatTime(log.timestamp, log.sipMessage?.timestampMicros);
      const direction = log.sipMessage?.direction === 'sent' ? 'TX' : 'RX';
      const wire = wireSummary(log.sipMessage);
      const label = `#${i + 1} ${direction} ${redactSip(row.label)} · ${path} · ${time}${wire ? ` · ${wire}` : ''}`;
      return { log, key: packetKey(log), label };
    });
  }, [group]);
  const first = choices.findIndex(item => item.log === anchor);
  const second = choices.findIndex(item => item.key === target);
  const other = choices[second];
  const packet = useSipPacket(other?.log, loadRawMessage);
  const reverse = second < first;
  return <>
    <div className="flex max-h-40 shrink-0 flex-wrap items-center gap-3 overflow-auto border-b bg-card px-4 py-2 text-xs">
      <span className="min-w-0 flex-1 basis-72 font-mono leading-5 wrap-anywhere select-text">{choices[first].label}</span>
      <label className="flex min-w-0 flex-1 basis-80 items-center gap-2">
        <span className="shrink-0 font-medium">{copy.comparisonTarget}</span>
        <SelectField className="min-w-0 flex-1 bg-card px-2 font-mono text-xs" size="sm" aria-label={copy.comparisonTarget}
          value={other ? target : ''} onValueChange={setTarget}>
          <SelectOption value="" disabled>{copy.chooseMessage}</SelectOption>
          {choices.map(({ key, log, label }) => log !== anchor && <SelectOption key={key} value={key} disabled={!log.sipMessage?.raw && !log.sipMessage?.hasRaw}>{label}</SelectOption>)}
        </SelectField>
      </label>
    </div>
    {!other ? <p className="p-4 text-sm text-muted-foreground">{copy.chooseMessage}</p> : packet.source ? (
      <SipSourceView locale={locale} source={reverse ? packet.source : source} comparison={reverse ? source : packet.source}
        labels={reverse ? [other.label, choices[first].label] : [choices[first].label, other.label]} />
    ) : <PacketNotice packet={packet} />}
  </>;
}

export function RawSipMessagePanel({ group, index, sources, audio, loadRawMessage, onStep, onClose }: RawSipMessagePanelProps) {
  const { messages: { consoleInspector: copy } } = useI18n();
  const [mode, setMode] = useState<'split' | 'full' | 'compare'>('split');
  const trigger = useRef<HTMLButtonElement | null>(null);
  const { rows } = group;
  const row = rows[index];
  const anchor = row.log;
  const packet = useSipPacket(anchor, loadRawMessage);
  const { source } = packet;
  const peer = useMemo(() => pairedRow(index, sources), [index, sources]);
  const suggested = peer !== undefined ? rows[peer].log : undefined;
  const compareLabel = peer !== undefined ? copy.compareHops : copy.compareRaw;
  const comparing = mode === 'compare';

  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    if (mode !== 'split') focusSipSearch(event);
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || comparing ||
      (event.target as Element).closest('input,textarea,select,[contenteditable=true]')) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    event.stopPropagation();
    onStep(event.key === 'ArrowDown' ? 1 : -1);
  }

  const sent = anchor.sipMessage?.direction === 'sent';
  const direction = <span className={sent
    ? 'shrink-0 rounded bg-accent px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-text)]'
    : 'shrink-0 rounded bg-[var(--flow-success-bg)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--flow-success-text)]'}>
    {sent ? 'TX' : 'RX'}
  </span>;
  const controls = <div className="flex shrink-0 items-center gap-1 rounded-md bg-muted/70 p-0.5 text-xs">
    <Button variant="ghost" size="icon-xs" disabled={index === 0} title={copy.previousRaw} aria-label={copy.previousRaw} aria-keyshortcuts="ArrowUp" onClick={() => onStep(-1)}><ArrowUp /></Button>
    <span className="font-mono text-[11px] tabular-nums text-muted-foreground"><strong className="text-foreground">{index + 1}</strong>/{rows.length}</span>
    <Button variant="ghost" size="icon-xs" disabled={index === rows.length - 1} title={copy.nextRaw} aria-label={copy.nextRaw} aria-keyshortcuts="ArrowDown" onClick={() => onStep(1)}><ArrowDown /></Button>
  </div>;
  const packets = <SipPacket key={row.id} log={anchor} packet={packet} audio={audio} />;

  return <section aria-label={copy.raw} data-sip-inspector="" tabIndex={0} onKeyDown={keyboard}
    className="@container/raw flex min-h-44 min-w-0 shrink-0 basis-[58%] flex-col overflow-auto border-t bg-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @min-[54rem]/inspector:min-h-0 @min-[54rem]/inspector:basis-[clamp(22rem,calc(100%-40rem),49%)] @min-[54rem]/inspector:border-t-0 @min-[54rem]/inspector:border-l">
    <header className="sticky top-0 z-10 flex shrink-0 items-center gap-1 bg-card p-1 pl-2">
      {direction}
      <h3 className="mr-auto truncate text-[13px] font-semibold" title={copy.raw}>{copy.raw}</h3>
      {controls}
      <Button size="sm" variant="ghost" className="gap-1 px-2 text-xs text-[var(--accent-text)]" aria-label={compareLabel} title={compareLabel}
        disabled={!source || rows.length < 2} onClick={event => { trigger.current = event.currentTarget; setMode('compare'); }}>
        <GitCompareArrows /><span className="hidden @min-[30rem]/raw:inline">{compareLabel}</span>
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label={copy.expandRaw} title={copy.expandRaw}
        onClick={event => { trigger.current = event.currentTarget; setMode('full'); }}><Maximize2 /></Button>
      <Button size="icon-sm" variant="ghost" aria-label={copy.closeRaw} title={copy.closeRaw} onClick={onClose}><X /></Button>
    </header>
    {mode === 'split' ? <div className="flex min-h-64 flex-1 flex-col">{packets}</div> : <Dialog open onOpenChange={open => { if (!open) setMode('split'); }}>
      <DialogPortal>
        <DialogOverlay />
        <DialogSurface aria-describedby={undefined} onKeyDown={keyboard}
          onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}
          className="fixed inset-0 z-50 flex min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground">
          <header className="operator-bar flex h-12 shrink-0 items-center gap-2 px-3">
            {!comparing && direction}
            <DialogTitle className="mr-auto truncate text-base font-semibold">{comparing ? copy.compareRaw : copy.raw}</DialogTitle>
            {!comparing && controls}
            <DialogClose asChild><Button variant="ghost" size="sm" aria-label={copy.restoreRaw} title={copy.restoreRaw}>
              <Minimize2 /><span className="hidden sm:inline">{copy.restoreRaw}</span>
            </Button></DialogClose>
          </header>
          {comparing && anchor && source ? <Comparison group={group} anchor={anchor} source={source} suggested={suggested} loadRawMessage={loadRawMessage} /> : packets}
        </DialogSurface>
      </DialogPortal>
    </Dialog>}
  </section>;
}
