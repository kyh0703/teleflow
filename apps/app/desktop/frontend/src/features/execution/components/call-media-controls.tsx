import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import { SendLiveDTMF } from '../../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import type { TrafficSample } from '../lib/rtp-traffic';

export function CallMediaControls({ track, running, label }: { track: TrafficSample; running: boolean; label: string }) {
  const { messages: { consoleInspector: { rtp: copy } } } = useI18n();
  const [open, setOpen] = useState(false);
  const [digits, setDigits] = useState('');
  const [method, setMethod] = useState('rtp');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ method: string; count: number } | 'error'>();
  const valid = /^[0-9*#A-D]{1,32}$/.test(digits);
  const active = running && !track.final;
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!active || !valid || pending) return;
    setPending(true);
    setResult(undefined);
    try {
      await SendLiveDTMF(track.instanceId, track.sipCallId, digits, method);
      setResult({ method, count: digits.length });
      setDigits('');
    } catch {
      setResult('error');
    } finally {
      setPending(false);
    }
  }
  const control = 'h-7 rounded border border-input bg-background px-2 text-xs';
  return <>
    {active && track.recording === 'active' && <span className="font-sans font-medium text-destructive">{copy.recording}</span>}
    {active && <Button className={`${control} font-semibold text-[var(--accent-text)]`} type="button" variant="outline" size="xs" aria-label={`${label} DTMF`} aria-expanded={open} onClick={() => setOpen(!open)}>DTMF</Button>}
    {active && open && <form className="flex flex-wrap items-center gap-1 py-1" onSubmit={send}>
      <SelectField className={`${control} w-auto py-0`} aria-label={copy.method} value={method} disabled={pending} onValueChange={setMethod}>
        <SelectOption value="rtp">RTP · 4733</SelectOption><SelectOption value="sip-info">SIP INFO</SelectOption>
      </SelectField>
      <Input className={`${control} w-28 md:text-xs`} aria-label={copy.digits} autoComplete="off" placeholder="0–9 * # A–D" type="password" maxLength={32} disabled={pending} value={digits} aria-invalid={!!digits && !valid}
        onChange={event => { setDigits(event.target.value.toUpperCase()); setResult(undefined); }} />
      <Button type="submit" size="xs" className="h-7 rounded font-sans" disabled={!valid || pending}>{pending ? copy.sending : copy.send}</Button>
    </form>}
    {result && <span role="status" className={`font-sans ${result === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>
      {result === 'error' ? copy.toneError : `${result.method === 'rtp' ? copy.sentRtp : copy.sentInfo} · ${copy.sentDigits} ${result.count}`}
    </span>}
    {track.recording === 'failed' && <span role="status" className="text-destructive">{copy.recordingError}</span>}
    {track.recording === 'empty' && <span>{copy.emptyRecording}</span>}
  </>;
}
