import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { PhoneCommand } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { useMutation } from '@tanstack/react-query';
import { Headphones, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { prepareDeviceAudio, startDeviceAudio } from './device-audio';
import { usePhone, type Line } from './phone-session';

type Devices = { id: string; call: string; mic: boolean; speaker: boolean };
type Prepared = Awaited<ReturnType<typeof prepareDeviceAudio>>;
type Request = Devices & { controller: AbortController; prepared?: Prepared };
type Reservation = { line: Line; controller: AbortController; prepared?: Prepared; call?: string };
type PreflightResult = 'unavailable' | 'occupied' | 'cancelled' | 'sent';
type VoiceState = {
  owner?: Devices;
  pending: boolean;
  failed?: string;
  change: (line: Line, mic: boolean, speaker: boolean) => void;
  begin: (line: Line, controller: AbortController, send: () => Promise<void>) => Promise<PreflightResult>;
  hangup: (line: Line) => Promise<void>;
};
const VoiceContext = createContext<VoiceState | null>(null);
export function useVoice() {
  const value = useContext(VoiceContext);
  if (!value) throw new Error('VoiceProvider is required');
  return value;
}

function connected(request: Request) {
  const line = usePhone.getState().lines[request.id];
  return line?.phase === 'connected' && line.sipCallId === request.call && !!request.call;
}

export function VoiceProvider({ children }: { children: ReactNode }) {
  const current = useRef<Request>();
  const reservation = useRef<Reservation>();
  const draining = useRef<Promise<void>>();
  const release = useRef<() => Promise<void>>();
  const [lost, setLost] = useState<string>();
  const devices = useMutation({
    scope: { id: 'phone-devices' },
    mutationFn: async (next: Request) => {
      const { id, call, mic, speaker, controller } = next;
      const close = release.current;
      release.current = undefined;
      if (close) await close();
      if (draining.current) await draining.current;
      if (controller.signal.aborted || !connected(next) || (!mic && !speaker)) {
        if (next.prepared) await next.prepared.close();
        if (current.current === next) current.current = undefined;
        return null;
      }
      const prepared = next.prepared;
      next.prepared = undefined;
      const stop = await startDeviceAudio(id, call, mic, speaker, controller.signal, () => {
        if (current.current !== next || controller.signal.aborted) return;
        release.current = undefined;
        current.current = undefined;
        setLost(call);
      }, prepared);
      if (controller.signal.aborted || !connected(next) || current.current !== next) {
        await stop();
        return null;
      }
      release.current = stop;
      return next;
    },
    onError: (_, next) => {
      if (current.current === next) current.current = undefined;
    },
  });
  const { reset, mutate } = devices;

  function cancelReservation(item: Reservation) {
    if (reservation.current !== item) return;
    reservation.current = undefined;
    item.controller.abort();
    if (item.prepared) void item.prepared.close().catch(() => setLost(item.call));
  }

  async function begin(line: Line, controller: AbortController, send: () => Promise<void>): Promise<PreflightResult> {
    if (reservation.current || current.current || devices.isPending) return 'occupied';
    const item: Reservation = { line, controller, call: line.phase === 'incoming' ? line.sipCallId : undefined };
    reservation.current = item;
    try {
      item.prepared = await prepareDeviceAudio(controller.signal);
    } catch {
      const cancelled = controller.signal.aborted;
      cancelReservation(item);
      return cancelled ? 'cancelled' : 'unavailable';
    }
    const { lines, selected } = usePhone.getState();
    if (controller.signal.aborted || lines[line.instanceId] !== line || (selected && selected !== line.instanceId)) {
      if (reservation.current === item) reservation.current = undefined;
      await item.prepared.close();
      return 'cancelled';
    }
    try {
      await send();
      return 'sent';
    } catch (error) {
      cancelReservation(item);
      throw error;
    }
  }

  const revoke = useCallback(() => {
    const request = current.current;
    current.current = undefined;
    request?.controller.abort();
    const close = release.current;
    release.current = undefined;
    if (close) draining.current = close().catch(() => setLost(request?.call));
    reset();
    return draining.current;
  }, [reset]);

  async function hangup(line: Line) {
    const id = line.instanceId;
    const call = line.sipCallId;
    const item = reservation.current;
    if (item?.line.instanceId === id && item.call === call) cancelReservation(item);
    const owner = current.current;
    if (owner?.id === id && owner.call === call) await revoke();
    const latest = usePhone.getState().lines[id];
    if (latest?.sipCallId !== call || latest.phase === 'incoming' || latest.phase === 'ended') return;
    await PhoneCommand(id, 'hangup', '');
  }

  useEffect(() => {
    const held = new Map<string, Devices>();
    function activate(devices: Devices, prepared?: Prepared) {
      const next = { ...devices, prepared, controller: new AbortController() };
      current.current = next;
      setLost(undefined);
      mutate(next);
    }
    const unsubscribe = usePhone.subscribe(({ lines, selected }) => {
      const request = current.current;
      if (request && !connected(request)) {
        const line = lines[request.id];
        if (line?.phase === 'held' && line.sipCallId === request.call && release.current) {
          held.set(request.id, { id: request.id, call: request.call, mic: request.mic, speaker: request.speaker });
        }
        revoke();
      }
      const item = reservation.current;
      if (item) {
        const id = item.line.instanceId;
        const line = lines[id];
        if (line === item.line) {
          if (!item.prepared && selected && selected !== id) cancelReservation(item);
        } else if (!item.prepared || !line?.sipCallId || (item.call && item.call !== line.sipCallId)) {
          cancelReservation(item);
        } else if (line.phase === 'dialing' && item.line.phase !== 'incoming') {
          item.call = line.sipCallId;
        } else if (line.phase === 'connected' && (!selected || selected === id)) {
          reservation.current = undefined;
          activate({ id, call: line.sipCallId, mic: true, speaker: true }, item.prepared);
        } else cancelReservation(item);
      }
      for (const [id, previous] of held) {
        const line = lines[id];
        if (line?.phase === 'held' && line.sipCallId === previous.call) continue;
        held.delete(id);
        if (!reservation.current && !current.current && line?.phase === 'connected' &&
            line.sipCallId === previous.call && (!selected || selected === id)) activate(previous);
      }
    });
    function stop() {
      if (reservation.current) cancelReservation(reservation.current);
      held.clear();
      revoke();
    }
    window.addEventListener('pagehide', stop);
    return () => {
      unsubscribe();
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [revoke, mutate]);
  function change(line: Line, mic: boolean, speaker: boolean) {
    if (devices.isPending || reservation.current) return;
    const next = { id: line.instanceId, call: line.sipCallId, mic, speaker, controller: new AbortController() };
    if (!connected(next)) return;
    current.current = next;
    setLost(undefined);
    devices.mutate(next);
  }
  const owner = devices.data && devices.data === current.current ? devices.data : undefined;
  return (
    <VoiceContext.Provider
      value={{ owner, pending: devices.isPending, failed: devices.isError ? devices.variables.call : lost, change, begin, hangup }}
    >
      {children}
    </VoiceContext.Provider>
  );
}

export function VoiceControls({ id }: { id: string }) {
  const ko = useI18n().locale === 'ko';
  const line = usePhone((s) => s.lines[id]);
  const { owner, pending, failed, change } = useVoice();
  if (!line || line.phase !== 'connected') return null;
  const device = owner?.id === id && owner.call === line.sipCallId ? owner : undefined;
  const MicIcon = device?.mic ? Mic : MicOff;
  const SpeakerIcon = device?.speaker ? Volume2 : VolumeX;
  const another = owner && !device;
  return (
    <div className="space-y-2 border-b pb-2.5">
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
        {pending ? (
          <span className="text-muted-foreground">{ko ? '장치 연결 중…' : 'Connecting…'}</span>
        ) : (
          <>
            <span className={device?.mic ? 'text-[var(--flow-success-text)]' : 'text-muted-foreground'}>
              {device?.mic ? (ko ? '내 음성 송출 켜짐' : 'Microphone enabled') : ko ? '마이크 꺼짐' : 'Microphone off'}
            </span>
            <span className={device?.speaker ? 'text-[var(--flow-success-text)]' : 'text-muted-foreground'}>
              {device?.speaker ? (ko ? '스피커 켜짐' : 'Speaker enabled') : ko ? '스피커 꺼짐' : 'Speaker disabled'}
            </span>
          </>
        )}
      </div>
      {!device && (
        <Button disabled={pending} className="h-auto min-h-9 w-full text-wrap" onClick={() => change(line, true, true)}>
          <Headphones />
          {another
            ? ko
              ? '이 통화로 오디오 전환'
              : 'Move audio to this call'
            : ko
              ? '마이크와 스피커 켜기'
              : 'Enable microphone and speaker'}
        </Button>
      )}
      {another ? (
        <p className="text-xs text-muted-foreground">
          {ko
            ? `${owner.id}에서 오디오를 사용 중입니다. 전환하면 이 통화에 마이크와 스피커가 연결됩니다.`
            : `Audio is on ${owner.id}. Switching enables the microphone and speaker here.`}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button
            size="sm"
            variant={device?.mic ? 'secondary' : 'outline'}
            disabled={pending}
            aria-pressed={!!device?.mic}
            onClick={() => change(line, !device?.mic, !!device?.speaker)}
          >
            <MicIcon aria-hidden />
            {device?.mic ? (ko ? '음소거' : 'Mute') : ko ? '마이크 켜기' : 'Unmute'}
          </Button>
          <Button
            size="sm"
            variant={device?.speaker ? 'secondary' : 'outline'}
            disabled={pending}
            aria-pressed={!!device?.speaker}
            onClick={() => change(line, !!device?.mic, !device?.speaker)}
          >
            <SpeakerIcon aria-hidden />
            {device?.speaker ? (ko ? '스피커 끄기' : 'Speaker off') : ko ? '스피커 켜기' : 'Speaker on'}
          </Button>
        </div>
      )}
      {failed === line.sipCallId && (
        <p role="alert" className="text-xs text-destructive">
          {ko
            ? '장치 연결 실패. 마이크 권한과 기본 입출력 장치를 확인하세요.'
            : 'Check microphone permissions and the default audio devices.'}
        </p>
      )}
    </div>
  );
}
