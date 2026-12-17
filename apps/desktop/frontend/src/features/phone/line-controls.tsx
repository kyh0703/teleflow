import { useEffect, useRef, useState } from 'react';
import { portraits } from '@/assets/call/portraits';
import { useExecutionStore } from '../execution/store/execution-store';
import { trafficKey, trafficStatus } from '../execution/lib/rtp-traffic';
import { redactSip } from '../execution/lib/redact-sip';
import { useMutation } from '@tanstack/react-query';
import {
  ArrowDownLeft, ArrowRightLeft, ArrowUpRight, AudioLines, Delete, LoaderCircle,
  Pause, Phone, PhoneIncoming, PhoneOff, PhoneOutgoing, Play, RotateCcw, Square,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupButton, InputGroupInput } from '@/components/ui/input-group';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Disclosure } from '@/components/ui/disclosure';
import { useI18n } from '@/lib/i18n/provider';
import { AudioSourcePicker } from '@/features/scenario/builder/components/properties/audio-source-picker';
import type { CommandNodeData } from '@/features/scenario/builder/types/scenario';
import { PhoneCommand, SendLiveDTMF } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { useVoice, VoiceControls } from './voice-controls';
import { usePhone, type Line, type Phase } from './phone-session';
import { mediaIssue } from './operator-health';

export function phaseName(phase: Phase, ko: boolean) {
  return (
    ko
      ? {
          ready: '발신 대기',
          dialing: '발신 중',
          incoming: '수신 중',
          connected: '통화 중',
          held: '보류',
          ended: '통화 종료',
          error: '오류',
        }
      : {
          ready: 'Ready',
          dialing: 'Dialing',
          incoming: 'Incoming',
          connected: 'Connected',
          held: 'On hold',
          ended: 'Ended',
          error: 'Error',
        }
  )[phase];
}
const digits = '123456789*0#'.split('');
const letters = ['', 'ABC', 'DEF', 'GHI', 'JKL', 'MNO', 'PQRS', 'TUV', 'WXYZ', '', '+', ''];

function ConversationTime({ line }: { line: Line }) {
  const since = useExecutionStore(
    (s) =>
      s.callMessages.find(
        (log) =>
          log.instanceId === line.instanceId &&
          log.sipMessage?.callId === line.sipCallId &&
          log.sipMessage.method === 'INVITE' &&
          log.sipMessage.responseCode === 200,
      )?.timestamp,
  );
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!since) return null;
  const elapsed = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <span className="font-mono tabular-nums">
      {String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}
    </span>
  );
}

function LineMedia({ line, onListen }: { line: Line; onListen: () => void }) {
  const { locale, messages: { consoleInspector: { rtp: copy } } } = useI18n();
  const key = trafficKey(line.instanceId, line.sipCallId);
  const track = useExecutionStore((state) => state.rtpTraffic[key]);
  if (!track) return null;
  const status = trafficStatus(track, line.phase === 'connected' || line.phase === 'held');
  const missing = track.warnRtp !== false && mediaIssue(track);
  const inactive = !track.monitored || status === 'pausedRx' || status === 'notReading';
  const rx = inactive && !track.received ? '—' : track.received;
  const tx = track.media?.txEnabled === false && !track.sent ? '—' : track.sent;
  return (
    <section aria-label={copy.packets} className="space-y-1.5 rounded-lg bg-muted/65 px-2.5 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
        <span className="font-sans font-medium text-muted-foreground">RTP</span>
        <span className="inline-flex items-center gap-1">
          <ArrowDownLeft aria-hidden className="size-3.5 text-[var(--accent-text)]" />
          RX {rx}
        </span>
        <span className="inline-flex items-center gap-1">
          <ArrowUpRight aria-hidden className="size-3.5 text-[var(--flow-success-text)]" />
          TX {tx}
        </span>
        {track.recording === 'active' && (
          <span className="ml-auto font-semibold text-destructive" aria-label={copy.recording}>REC</span>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-muted-foreground">
        <span className={missing ? 'font-medium text-destructive' : undefined}>
          {missing ? copy.txOnly : status === 'rxOnly' && track.media?.txEnabled === false ? copy.hold : copy[status]}
        </span>
        {track.recording === 'ready' && track.recordingUrl && track.recordingStartedAt != null && (
          <Button type="button" size="xs" variant="outline" className="text-[var(--accent-text)]" onClick={onListen}>
            <AudioLines />
            {locale === 'ko' ? '녹취 재생' : 'Play recording'}
          </Button>
        )}
        {track.recording === 'failed' && <span role="alert" className="text-destructive">{copy.recordingError}</span>}
        {track.recording === 'empty' && <span>{copy.emptyRecording}</span>}
      </div>
    </section>
  );
}

const dialable = /^[0-9*#+]+$/;

export function DialPad({ target, setTarget, dial, busy, registerFirst }: {
  target: string;
  setTarget: (value: string) => void;
  dial?: (number: string) => void;
  busy?: boolean;
  registerFirst?: boolean;
}) {
  const ko = useI18n().locale === 'ko';
  const valid = dialable.test(target);
  return (
    <form onSubmit={event => {
      event.preventDefault();
      if (valid && !busy) dial?.(target);
    }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-2">
        <InputGroup className="h-11 rounded-lg shadow-none">
          <InputGroupInput
            aria-label={ko ? '발신 번호' : 'Destination'}
            placeholder={ko ? '전화번호 입력' : 'Enter number'}
            type="tel"
            autoComplete="off"
            maxLength={64}
            aria-invalid={!!target && !valid}
            value={target}
            onChange={event => setTarget(event.target.value)}
            className="h-full px-10 text-center text-xl font-medium tracking-wide tabular-nums placeholder:text-sm placeholder:tracking-normal md:text-xl"
          />
          <InputGroupButton size="icon-sm" className="absolute right-1 text-muted-foreground"
            disabled={!target} aria-label={ko ? '한 자리 삭제' : 'Backspace'} onClick={() => setTarget(target.slice(0, -1))}>
            <Delete />
          </InputGroupButton>
        </InputGroup>
        {target && !valid && <p role="alert" className="text-xs text-destructive">
          {ko ? '숫자와 *, #, +만 입력하세요.' : 'Use digits, *, # or + only.'}
        </p>}
        <div className="grid grid-cols-3 gap-2">
          {digits.map((digit, i) => (
            <Button type="button" variant="secondary" size="custom" key={digit} aria-label={digit}
              className="grid h-11 grid-rows-[1.25rem_0.75rem] content-center justify-items-center gap-0 rounded-lg bg-muted/75 p-0 tabular-nums hover:bg-accent hover:text-[var(--accent-text)] active:bg-accent"
              onClick={() => setTarget((target + digit).slice(0, 64))}>
              <span className="text-xl leading-5 font-medium">{digit}</span>
              {letters[i] && <span aria-hidden className="text-[10px] leading-3 tracking-widest text-muted-foreground">{letters[i]}</span>}
            </Button>
          ))}
        </div>
        <Button className="h-11 w-full rounded-lg font-semibold" type="submit" disabled={!dial || busy || !valid}>
          {busy ? <LoaderCircle className="animate-spin" /> : <Phone />}
          {registerFirst ? (ko ? '등록 후 전화 걸기' : 'Register and call') : (ko ? '전화 걸기' : 'Call')}
        </Button>
      </fieldset>
    </form>
  );
}

export function LineControls({ line, index, onListen, initialNumber = '', takeDial }: {
  line: Line;
  index: number;
  onListen: () => void;
  initialNumber?: string;
  takeDial?: () => string | undefined;
}) {
  const ko = useI18n().locale === 'ko';
  const { instanceId: id, phase, peer, sipCallId } = line;
  const [target, setTarget] = useState(initialNumber);
  const [transfer, setTransfer] = useState<{ call: string; number: string }>();
  const transferTarget = transfer?.call === sipCallId ? transfer.number : '';
  const { begin, hangup } = useVoice();
  const [checking, setChecking] = useState<AbortController>();
  useEffect(() => () => checking?.abort(), [checking]);
  const request = useMutation({
    mutationFn: async ({ action, value, withoutDevices, source }: {
      action: string; value: string; withoutDevices: boolean; source: Line;
    }) => {
      const send = async () => { await PhoneCommand(id, action, value); };
      if (action === 'hangup') {
        await hangup(source);
        return 'sent';
      }
      if (action === 'dial' || action === 'answer') {
        if (usePhone.getState().lines[id] !== source) return 'cancelled';
        if (!withoutDevices) {
          const controller = new AbortController();
          setChecking(controller);
          try {
            return await begin(source, controller, () => {
              setChecking(undefined);
              return send();
            });
          } finally {
            setChecking(undefined);
          }
        }
      }
      await send();
      return 'sent';
    },
    onSuccess: (result, { action }) => {
      if (result !== 'sent') return;
      if (action === 'dial') setTarget('');
      if (action === 'transfer') setTransfer(undefined);
    },
  });
  const dispatch = request.mutate;
  useEffect(() => {
    const number = takeDial?.();
    if (number && line.phase === 'ready') {
      setTarget(number);
      dispatch({ action: 'dial', value: number, withoutDevices: false, source: line });
    }
  }, [takeDial, line, dispatch]);
  const blocked = request.isSuccess && request.variables.source === line &&
    (request.data === 'unavailable' || request.data === 'occupied') &&
    (request.variables.action !== 'dial' || request.variables.value === target);
  const busy = request.isPending ? request.variables.action : '';
  const [audio, setAudio] = useState<Pick<CommandNodeData, 'builtinAudio' | 'filePath'>>({
    builtinAudio: 'hello-ko',
  });
  const active = phase === 'connected';
  const held = phase === 'held';
  const incoming = phase === 'incoming';
  const idle = phase === 'ready' || phase === 'ended' || (phase === 'error' && !!(peer || sipCallId));
  const phaseColor = phase === 'error'
    ? 'text-destructive'
    : held
      ? 'text-[var(--flow-event-ink)]'
      : active || incoming || phase === 'ready'
        ? 'text-[var(--flow-success-text)]'
        : 'text-muted-foreground';
  function command(action: string, value = '', withoutDevices = false) {
    if (!busy || action === 'hangup') request.mutate({ action, value, withoutDevices, source: line });
  }
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2.5 border-b pb-2.5">
        <img className="size-10 shrink-0" alt="" src={portraits[index % portraits.length]} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xl font-semibold tracking-tight tabular-nums">
            {!idle && peer ? redactSip(peer) : `DN ${id}`}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-xs">
            {!idle && peer && <span className="text-muted-foreground">DN {id}</span>}
            <span role="status" className={`inline-flex items-center gap-1.5 font-medium ${phaseColor}`}>
              {incoming ? <PhoneIncoming aria-hidden className="size-3.5" /> :
                phase === 'dialing' ? <PhoneOutgoing aria-hidden className="size-3.5" /> :
                <span className="size-1.5 rounded-full bg-current" />}
              {phaseName(phase, ko)}
            </span>
          </div>
        </div>
        {(active || held) && <ConversationTime line={line} />}
      </div>
      {(request.isError || line.error) && (
        <p role="alert" className="rounded-md bg-destructive/5 p-2 text-xs break-words text-destructive">
          {redactSip(line.error) ||
            (ko
              ? '요청 실패. SIP 응답과 통화 상태를 확인하세요.'
              : 'Request failed. Check the SIP response and line state.')}
        </p>
      )}
      {idle && peer && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="max-w-full justify-start text-xs text-muted-foreground"
          onClick={() => setTarget(peer)}
        >
          <RotateCcw />
          {ko ? '번호 다시 입력' : 'Use last number'}
          <span className="truncate font-mono text-foreground">{redactSip(peer)}</span>
        </Button>
      )}
      {idle && sipCallId && <LineMedia line={line} onListen={onListen} />}
      {checking && (idle || incoming) && (
        <div className="flex items-center gap-2 text-xs" role="status">
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          {ko ? '마이크와 스피커 확인 중…' : 'Checking microphone and speaker…'}
          <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={() => checking.abort()}>
            {ko ? '취소' : 'Cancel'}
          </Button>
        </div>
      )}
      {blocked && (
        <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-xs leading-5">
          <p role="alert">
            {request.data === 'occupied'
              ? ko ? '다른 통화에서 오디오 장치를 사용 중입니다.' : 'Another call is using the audio devices.'
              : ko ? '마이크와 스피커를 연결하고 마이크 권한을 허용해 주세요.' : 'Connect your microphone and speaker and allow microphone access.'}
          </p>
          <p className="text-muted-foreground">
            {ko ? '장치 없이 계속하면 내 목소리가 전송되지 않고 상대방 소리도 들리지 않습니다.' : 'Without devices, you cannot speak or hear the other party.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => command(request.variables.action, request.variables.value)}>
              {ko ? '다시 시도' : 'Retry'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => command(request.variables.action, request.variables.value, true)}>
              {ko ? '장치 없이 계속' : 'Continue without devices'}
            </Button>
          </div>
        </div>
      )}
      {idle && <DialPad target={target} setTarget={setTarget} busy={!!busy} dial={number => command('dial', number)} />}
      {incoming && (
        <div className="grid grid-cols-2 gap-2">
          <Button className="h-11" disabled={!!busy} onClick={() => command('answer')}>
            <PhoneIncoming />
            {ko ? '받기' : 'Answer'}
          </Button>
          <Button className="h-11" variant="destructive" disabled={!!busy} onClick={() => command('reject')}>
            <PhoneOff />
            {ko ? '거절' : 'Reject'}
          </Button>
        </div>
      )}
      {(active || held || phase === 'dialing') && (
        <div className="flex gap-2">
          {(active || held) && (
            <Button
              variant={held ? 'default' : 'outline'}
              className="h-11 flex-1"
              disabled={!!busy}
              onClick={() => command(held ? 'resume' : 'hold')}
            >
              {held ? <Play /> : <Pause />}
              {held ? (ko ? '복귀' : 'Resume') : ko ? '보류' : 'Hold'}
            </Button>
          )}
          <Button
            variant="destructive"
            disabled={busy === 'hangup'}
            className="h-11 flex-1"
            onClick={() => command('hangup')}
          >
            <PhoneOff />
            {ko ? '끊기' : 'Hang up'}
          </Button>
        </div>
      )}
      {(active || held) && <LineMedia line={line} onListen={onListen} />}
      {held && (
        <p className="text-xs leading-5 text-muted-foreground">
          {ko ? '복귀 후 이 통화의 오디오를 다시 켜세요.' : 'Enable audio again after resuming this call.'}
        </p>
      )}
      {active && (
        <>
          <VoiceControls key={sipCallId} id={id} />
          <TonePad key={`tones-${sipCallId}`} line={line} />
          <Disclosure className="space-y-2 border-t pt-2 text-sm" triggerClassName="py-1 font-medium"
            title={<><ArrowRightLeft aria-hidden className="size-4 text-muted-foreground" />{ko ? '통화 전환' : 'Blind transfer'}</>}>
            <div className="flex items-center gap-2">
              <Input
                type="tel"
                autoComplete="off"
                aria-label={ko ? '전환 번호' : 'Transfer number'}
                placeholder={ko ? '전환 번호' : 'Transfer number'}
                value={transferTarget}
                aria-invalid={!!transferTarget && !dialable.test(transferTarget)}
                onChange={(e) => setTransfer({ call: sipCallId, number: e.target.value })}
              />
              <Button
                variant="outline"
                disabled={!!busy || !dialable.test(transferTarget)}
                onClick={() => command('transfer', transferTarget)}
              >
                REFER
              </Button>
            </div>
          </Disclosure>
          <Disclosure className="space-y-2 border-t pt-2 text-sm" triggerClassName="py-1 font-medium" contentClassName="space-y-2"
            title={<><AudioLines aria-hidden className="size-4 text-muted-foreground" />{ko ? '음원 송출' : 'Send audio'}</>}>
            <AudioSourcePicker data={{ command: 'PlayAudio', label: 'Audio', ...audio }} onUpdate={setAudio} />
            <p className="text-xs text-muted-foreground">
              {ko
                ? '음원을 보내는 동안 마이크 송출은 일시 중지됩니다.'
                : 'Microphone transmission pauses during playback.'}
            </p>
            <div className="flex gap-1">
              <Button
                size="sm"
                disabled={!!busy || !(audio.builtinAudio || audio.filePath)}
                onClick={() =>
                  void command('play', audio.builtinAudio ? `builtin:${audio.builtinAudio}` : audio.filePath)
                }
              >
                <Play />
                {ko ? '송출' : 'Send'}
              </Button>
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void command('stopAudio')}>
                <Square />
                {ko ? '중지' : 'Stop'}
              </Button>
            </div>
          </Disclosure>
        </>
      )}
    </div>
  );
}

function TonePad({ line }: { line: Line }) {
  const ko = useI18n().locale === 'ko';
  const [mode, setMode] = useState('rtp');
  const [count, setCount] = useState(0);
  const tone = useRef('');
  const send = useMutation({
    mutationFn: async () => {
      const digit = tone.current;
      tone.current = '';
      await SendLiveDTMF(line.instanceId, line.sipCallId, digit, mode);
    },
    onSuccess: () => setCount((n) => n + 1),
  });
  return (
    <fieldset disabled={send.isPending} className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
        <span
          role="status"
          aria-label="DTMF TX"
          aria-busy={send.isPending}
          className={`inline-flex items-center gap-1.5 font-medium tabular-nums ${send.isError ? 'text-destructive' : ''}`}
        >
          <span>DTMF · TX {count}</span>
          {send.isPending && <LoaderCircle aria-hidden className="size-3.5 animate-spin" />}
          {send.isPending ? (ko ? '전송 중' : 'Sending') : send.isError ? (ko ? '전송 실패' : 'Failed') : null}
        </span>
        <SelectField
          className="w-auto px-2 text-xs"
          value={mode}
          aria-label="DTMF"
          onValueChange={(value) => {
            setMode(value);
            setCount(0);
            send.reset();
          }}
        >
          <SelectOption value="rtp">RFC 4733</SelectOption>
          <SelectOption value="sip-info">SIP INFO</SelectOption>
        </SelectField>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {digits.map((digit) => (
          <Button
            key={digit}
            aria-label={`DTMF ${digit}`}
            type="button"
            variant="secondary"
            className="h-11 rounded-lg bg-muted/75 text-lg tabular-nums active:bg-accent"
            onClick={() => {
              tone.current = digit;
              send.mutate();
            }}
          >
            {digit}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}
