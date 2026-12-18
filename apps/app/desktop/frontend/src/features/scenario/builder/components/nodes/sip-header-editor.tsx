import { ArrowDown, ArrowUp, ArrowUpRight, Eye, ListPlus, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type RefObject, type SyntheticEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogSurface, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { formatMessage } from '@/lib/i18n/messages';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { getCanonicalCommandName } from '../../lib/command-number';
import { inspectSipHeaders, isSipHeader, MAX_SIP_HEADER_BYTES, MAX_SIP_HEADERS, sipHeaderTarget, trimHeaderField, type SipHeaderTarget } from '../../lib/sip-headers';
import type { CommandNodeData, SipHeader } from '../../types/scenario';

const examples: Record<string, string> = {
  'P-Asserted-Identity': '<sip:1001@example.com>',
  Diversion: '<sip:1002@example.com>;reason=busy',
  'Alert-Info': '<https://example.com/ring.wav>',
  'X-Trace-ID': '{{trace_id}}',
};

interface EditorProps {
  data: CommandNodeData;
  onApply: (headers: SipHeader[] | undefined) => void;
}

function stopCanvasEvent(event: SyntheticEvent) {
  event.stopPropagation();
}

export function SipHeaderEditor({ data, onApply }: EditorProps) {
  const { messages: { sipHeaders: copy } } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const target = sipHeaderTarget(data.command, data.responseCode);
  if (!target) return null;

  const count = Array.isArray(data.sipHeaders) ? data.sipHeaders.reduce((n, row) => row && row.enabled !== false ? n + 1 : n, 0) : 0;
  const label = `${copy.title}, ${formatMessage(copy.enabledCount, { count })}`;
  return (
    <>
      <Button ref={trigger} type="button" variant="outline" aria-label={label} title={label}
        aria-haspopup="dialog" aria-expanded={open}
        className="w-full justify-start"
        onClick={(event) => { event.stopPropagation(); setOpen(true); }}
        onDoubleClick={stopCanvasEvent}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}>
        <ListPlus aria-hidden="true" />
        {copy.title}
        <span className={cn('ml-auto tabular-nums text-muted-foreground', count > 0 && 'font-semibold text-[var(--flow-command-ink)]')}>{count}</span>
        <ArrowUpRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
      </Button>
      {open && <SipHeaderSheet data={data} target={target} returnFocus={trigger} onApply={onApply} onClose={() => setOpen(false)} />}
    </>
  );
}

interface SheetProps extends EditorProps {
  target: SipHeaderTarget;
  returnFocus: RefObject<HTMLButtonElement>;
  onClose: () => void;
}

function SipHeaderSheet({ data, target, returnFocus, onApply, onClose }: SheetProps) {
  const { messages: { sipHeaders: copy } } = useI18n();
  const [rows, setRows] = useState(() => Array.isArray(data.sipHeaders)
    ? data.sipHeaders.filter(isSipHeader).map((row, id) => ({ ...row, id })) : []);
  const [malformed, setMalformed] = useState(() => data.sipHeaders !== undefined &&
    (!Array.isArray(data.sipHeaders) || rows.length !== data.sipHeaders.length));
  const nextId = useRef(rows.length);
  const fieldId = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const { bytes, issue } = inspectSipHeaders(rows, copy);
  const full = rows.length >= MAX_SIP_HEADERS;
  const valid = !malformed && !issue;

  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    (document.getElementById(pendingFocus.current) ?? addButton.current)?.focus();
    pendingFocus.current = null;
  }, [rows]);

  function add(name = '') {
    const id = nextId.current++;
    pendingFocus.current = `${fieldId}-${id}-${name ? 'value' : 'name'}`;
    setRows([...rows, { id, name, value: '', enabled: true }]);
  }

  function edit(index: number, patch: Partial<SipHeader>) {
    setRows(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }

  function move(index: number, to: number) {
    const next = rows.slice();
    [next[index], next[to]] = [next[to], next[index]];
    setRows(next);
  }

  function remove(index: number) {
    const neighbor = rows[index + 1] ?? rows[index - 1];
    pendingFocus.current = `${fieldId}-${neighbor?.id}-name`;
    setRows(rows.filter((_, i) => i !== index));
  }

  function apply() {
    const headers = rows.map(({ name, value, enabled }) => ({
      name: trimHeaderField(name), value: trimHeaderField(value), enabled: enabled !== false,
    }));
    const current = data.sipHeaders;
    if ((current !== undefined && !Array.isArray(current)) || headers.length !== (current?.length ?? 0) ||
      headers.some((header, i) => {
        const previous = current?.[i];
        return !isSipHeader(previous) || previous.name !== header.name || previous.value !== header.value || (previous.enabled !== false) !== header.enabled;
      })) {
      onApply(headers.length ? headers : undefined);
    }
    onClose();
  }

  const preview = valid ? rows.filter((row) => row.enabled !== false)
    .map((row) => `${trimHeaderField(row.name)}: ${trimHeaderField(row.value)}`).join('\n') : '';

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPortal>
        <DialogOverlay className="bg-black/35" onClick={stopCanvasEvent} onContextMenu={stopCanvasEvent} />
        <DialogSurface className="nodrag nopan nowheel inset-y-0 right-0 flex h-dvh w-full max-w-[36rem] flex-col overflow-hidden border-l focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-safe:animate-in motion-safe:slide-in-from-right motion-safe:duration-200"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (document.getElementById(`${fieldId}-0-name`) ?? addButton.current)?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus.current?.focus({ preventScroll: true }); }}
          onEscapeKeyDown={(event) => { if (event.isComposing) event.preventDefault(); }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') event.preventDefault();
          }}
          onClick={stopCanvasEvent} onDoubleClick={stopCanvasEvent} onContextMenu={stopCanvasEvent}
          onDragOver={stopCanvasEvent} onDrop={stopCanvasEvent}>
          <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border bg-card px-4">
            <ListPlus aria-hidden="true" className="size-5 text-[var(--accent-text)]" />
            <DialogTitle className="text-base font-semibold">{copy.title}</DialogTitle>
            <span className="mr-auto truncate text-sm font-medium text-[var(--flow-command-ink)]">{getCanonicalCommandName(data.command)}</span>
            <DialogClose asChild>
              <Button type="button" size="icon-sm" variant="ghost" title={copy.close} aria-label={copy.close}><X aria-hidden="true" className="size-5" /></Button>
            </DialogClose>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <DialogDescription className="flex flex-col gap-1.5 border-b border-border bg-muted/50 px-5 py-4 text-xs leading-5">
              <span className="flex flex-wrap items-center gap-x-2 font-medium text-[var(--accent-text)]">
                <ArrowUpRight aria-hidden="true" className="size-4" />{copy[target.direction]}
                <strong className="font-mono text-sm text-foreground">{target.message}</strong>
              </span>
              {target.message === 'INVITE' ? copy.invite : copy.scope}
            </DialogDescription>
            <div className="flex flex-col gap-4 px-5 py-5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-medium text-muted-foreground">{copy.common}</span>
                {Object.keys(examples).map((name) => (
                  <Button key={name} type="button" size="xs" variant="outline" disabled={full} onClick={() => add(name)}>
                    <Plus aria-hidden="true" />{name}
                  </Button>
                ))}
              </div>
              <p className="text-xs leading-5 text-muted-foreground">{copy.pool}</p>
              {malformed && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive">
                  {copy.malformed}
                  <Button type="button" size="sm" variant="outline" onClick={() => setMalformed(false)}>{copy.discardMalformed}</Button>
                </div>
              )}
              {rows.length > 0 && (
                <ol className="divide-y divide-border border-y">
                  {rows.map((row, index) => {
                    const number = index + 1;
                    const enabled = row.enabled !== false;
                    const error = issue?.index === index ? issue : undefined;
                    const id = `${fieldId}-${row.id}`;
                    const label = (template: string) => formatMessage(template, { row: number });
                    return (
                      <li key={row.id} className="flex flex-col gap-2 py-3">
                        <div className="flex items-center gap-2">
                          <span className="mr-0.5 font-mono text-xs tabular-nums text-muted-foreground">{String(number).padStart(2, '0')}</span>
                          <Switch size="sm" checked={enabled} aria-label={label(copy.enable)} onCheckedChange={(checked) => edit(index, { enabled: checked })} />
                          <span className={cn('mr-auto text-xs', enabled ? 'text-[var(--flow-success-text)]' : 'text-muted-foreground')}>{enabled ? copy.enabled : copy.disabled}</span>
                          <Button type="button" variant="ghost" size="icon-xs" aria-label={label(copy.up)} title={label(copy.up)} disabled={!index} onClick={() => move(index, index - 1)}><ArrowUp aria-hidden="true" className="size-3.5" /></Button>
                          <Button type="button" variant="ghost" size="icon-xs" aria-label={label(copy.down)} title={label(copy.down)} disabled={number === rows.length} onClick={() => move(index, index + 1)}><ArrowDown aria-hidden="true" className="size-3.5" /></Button>
                          <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground hover:text-destructive" aria-label={label(copy.remove)} title={label(copy.remove)} onClick={() => remove(index)}><Trash2 aria-hidden="true" className="size-3.5" /></Button>
                        </div>
                        <div className="grid min-w-0 gap-2 min-[480px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                          {(['name', 'value'] as const).map((field) => (
                            <label key={field} className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
                              {copy[field]}
                              <Textarea id={`${id}-${field}`} aria-label={`${copy[field]} ${number}`} rows={1}
                                className={cn('max-h-32 min-h-9 min-w-0 resize-y bg-background px-2 font-mono text-[13px] font-normal shadow-none md:text-[13px]', enabled && 'text-foreground')}
                                placeholder={field === 'name' ? 'X-Trace-ID' : Object.hasOwn(examples, row.name) ? examples[row.name] : copy.value}
                                value={row[field]} autoComplete="off" spellCheck={false} autoCapitalize="none"
                                aria-invalid={error?.field === field} aria-describedby={error?.field === field ? `${id}-error` : undefined}
                                onChange={(event) => edit(index, { [field]: event.target.value })} />
                            </label>
                          ))}
                        </div>
                        {error && <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{error.message}</p>}
                      </li>
                    );
                  })}
                </ol>
              )}
              <div className="flex items-center justify-between gap-3">
                <Button ref={addButton} type="button" size="sm" variant="outline" disabled={full} onClick={() => add()}>
                  <Plus aria-hidden="true" />{copy.add}
                </Button>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">{rows.length} / {MAX_SIP_HEADERS}</span>
              </div>
              {issue && issue.index === undefined && <p role="alert" className="text-xs text-destructive">{issue.message}</p>}
              {valid && (
                <section aria-label={copy.preview} className="flex min-w-0 flex-col gap-2 border-t border-border pt-4">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Eye aria-hidden="true" className="size-4 text-muted-foreground" />{copy.preview}</h3>
                  {preview ? <pre className="select-text rounded-sm bg-muted p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{preview}</pre>
                    : <p className="text-sm text-muted-foreground">{copy.empty}</p>}
                </section>
              )}
            </div>
          </div>
          <footer className="flex shrink-0 flex-col gap-3 border-t border-border bg-card px-5 py-4">
            {valid && bytes > 0 && <p className="text-xs leading-5 text-[var(--flow-event-ink)]">{copy.udpSize}</p>}
            <p className="flex items-start gap-2 text-xs leading-5 text-muted-foreground"><ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{copy.warning}</p>
            <div className="flex items-center justify-end gap-2">
              {valid && <span className="mr-auto font-mono text-xs tabular-nums text-muted-foreground">{bytes} / {MAX_SIP_HEADER_BYTES} B</span>}
              <DialogClose asChild><Button type="button" variant="outline">{copy.cancel}</Button></DialogClose>
              <Button type="button" disabled={!valid} onClick={apply}>{copy.apply}</Button>
            </div>
          </footer>
        </DialogSurface>
      </DialogPortal>
    </Dialog>
  );
}
