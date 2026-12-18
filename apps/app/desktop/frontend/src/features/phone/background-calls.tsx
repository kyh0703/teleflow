import { useMutation } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { Mic, MicOff, PhoneCall, PhoneIncoming, PhoneOff, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import { usePersistFlowSession } from '@/features/scenario/hooks/use-persist-flow-session';
import { PhoneCommand } from '../../../bindings/teleflow/internal/adapters/wails/binding/enginebinding';
import { usePhone, type Line } from './phone-session';
import { useVoice } from './voice-controls';
import { redactSip } from '../execution/lib/redact-sip';

export function BackgroundCalls() {
  const lines = usePhone((s) => s.lines);
  const selected = usePhone((s) => s.selected);
  const inPhone = useLocation().pathname === '/flow/phone';
  const all = Object.values(lines);
  const visible = inPhone ? (lines[selected] ?? all[0]) : undefined;
  const calls = all.filter(
    (line) => line !== visible && ['connected', 'held', 'dialing', 'incoming'].includes(line.phase),
  );
  if (!calls.length) return null;
  return (
    <div className="flex max-h-32 shrink-0 flex-col divide-y overflow-auto border-b bg-card">
      {calls.map((line) => (
        <CallStrip key={`${line.instanceId}:${line.sipCallId}`} line={line} inPhone={inPhone} />
      ))}
    </div>
  );
}

function CallStrip({ line, inPhone }: { line: Line; inPhone: boolean }) {
  const ko = useI18n().locale === 'ko';
  const navigate = useNavigate();
  const persist = usePersistFlowSession();
  const { owner, change, pending, failed, hangup } = useVoice();
  const { instanceId: id, sipCallId: call, phase } = line;
  const device = owner?.id === id && owner.call === call ? owner : undefined;
  const MicIcon = device?.mic ? Mic : MicOff;
  const SpeakerIcon = device?.speaker ? Volume2 : VolumeX;
  const Incoming = phase === 'incoming' ? PhoneIncoming : PhoneCall;
  const state = ko
    ? { dialing: '발신 중', incoming: '수신 중', connected: '통화 중', held: '보류' }
    : { dialing: 'Dialing', incoming: 'Incoming', connected: 'Connected', held: 'On hold' };
  const end = useMutation({
    mutationFn: async () => {
      const current = usePhone.getState().lines[id];
      if (current?.sipCallId !== call || current.phase !== phase) return;
      if (phase === 'incoming') await PhoneCommand(id, 'reject', '');
      else await hangup(current);
    },
  });
  async function open() {
    if (!inPhone && !(await persist())) return;
    usePhone.setState({ selected: id });
    if (!inPhone) await navigate({ to: '/flow/phone' });
  }
  return (
    <section
      aria-label={`${ko ? '백그라운드 통화' : 'Background call'} ${id}`}
      className={`flex min-h-11 shrink-0 flex-wrap items-center gap-1.5 px-3 py-1 text-xs ${phase === 'incoming' ? 'bg-accent/65' : 'bg-muted/40'}`}
    >
      <Button variant="ghost" size="custom"
        type="button"
        className="mr-auto flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md p-1 font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => void open()}
      >
        <Incoming aria-hidden className="size-4 shrink-0 text-[var(--accent-text)]" />
        <span className="min-w-0 max-w-72 truncate font-mono">DN {id}{line.peer && ` · ${redactSip(line.peer)}`}</span>
        <span className={phase === 'held' ? 'text-[var(--flow-event-ink)]' : 'text-foreground'}>
          {phase in state ? state[phase as keyof typeof state] : ''}
        </span>
        <span className="font-semibold text-[var(--accent-text)]">{ko ? '통화 열기' : 'Open call'}</span>
      </Button>
      {device ? (
        <>
          <Button
            size="xs"
            variant={device.mic ? 'default' : 'outline'}
            disabled={pending}
            onClick={() => change(line, !device.mic, device.speaker)}
          >
            <MicIcon />
            {device.mic ? (ko ? '음소거' : 'Mute') : ko ? '마이크 켜기' : 'Unmute'}
          </Button>
          <Button
            size="icon-xs"
            variant="outline"
            disabled={pending}
            aria-label={device.speaker ? (ko ? '스피커 끄기' : 'Speaker off') : ko ? '스피커 켜기' : 'Speaker on'}
            onClick={() => change(line, device.mic, !device.speaker)}
          >
            <SpeakerIcon />
          </Button>
        </>
      ) : (
        phase === 'connected' && (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <MicOff className="size-3.5" />
            {pending ? (ko ? '장치 연결 중' : 'Connecting') : ko ? '마이크 꺼짐' : 'Microphone off'}
          </span>
        )
      )}
      {failed === call && (
        <span role="alert" className="text-destructive">
          {ko ? '장치 연결 실패' : 'Device unavailable'}
        </span>
      )}
      {end.isError && (
        <span role="alert" className="text-destructive">
          {ko ? '종료 실패' : 'Could not end call'}
        </span>
      )}
      <Button size="xs" variant="destructive" disabled={end.isPending} onClick={() => end.mutate()}>
        <PhoneOff />
        {phase === 'incoming' ? (ko ? '거절' : 'Reject') : ko ? '끊기' : 'Hang up'}
      </Button>
    </section>
  );
}
