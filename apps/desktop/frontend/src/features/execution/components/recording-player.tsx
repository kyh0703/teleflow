import { Download, Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { markerLabel, mediaMarkers, type RTPMarker } from '../lib/rtp-traffic';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { replaySpeeds, type RecordingReplay } from '../hooks/use-call-replay';
import { replayCopy } from './call-replay';

const copy = {
  en: {
    play: 'Play', pause: 'Pause', speed: 'Playback speed', seek: 'Seek recording', stereo: 'Stereo',
    jump: 'Jump to RTP event', gap: 'Gap',
    rx: 'RX · Received on the left', tx: 'TX · Sent on the right', loading: 'Loading waveform…',
    waveformError: 'Waveform unavailable', playError: 'Playback failed. Press Play to retry.',
    save: (channel: string) => `Save ${channel} WAV`, saveError: 'Could not save recording',
  },
  ko: {
    play: '재생', pause: '일시 정지', speed: '재생 속도', seek: '녹취 재생 위치', stereo: '스테레오',
    jump: 'RTP 이벤트로 이동', gap: '누락',
    rx: 'RX · 왼쪽 수신', tx: 'TX · 오른쪽 송신', loading: '파형 불러오는 중…',
    waveformError: '파형을 불러올 수 없습니다', playError: '재생하지 못했습니다. 재생을 다시 눌러 주세요.',
    save: (channel: string) => `${channel} WAV 저장`, saveError: '녹취를 저장하지 못했습니다',
  },
};

const sides = ['rx', 'tx'] as const;
const channels = ['stereo', ...sides] as const;
const rates = replaySpeeds;
type Channel = typeof channels[number];
type Position = { seconds: number; play: boolean };
type Strip = { path: string; viewBox: string };
type Waveform = { duration: number; rx: Strip; tx: Strip };
interface PlayerProps {
  url: string;
  label: string;
  seek?: { seconds: number };
  markers?: RTPMarker[];
  startedAt?: number;
  compact?: boolean;
  replay?: RecordingReplay;
  onSave?: (url: string, channel: Channel) => Promise<void>;
}

function clock(seconds: number) {
  const tenths = Math.floor(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

function strip(peaks: unknown): Strip {
  if (!Array.isArray(peaks) || !peaks.length) throw new Error('Missing audio peaks');
  let path = '';
  for (let i = 0; i < peaks.length; i++) {
    const peak = peaks[i];
    if (!Number.isFinite(peak) || peak < 0 || peak > 1) throw new Error('Invalid audio peak');
    if (peak) path += `M${i} -${peak}V${peak}`;
  }
  return { path, viewBox: `-0.5 -1 ${peaks.length} 2` };
}

async function loadWaveform(url: string, signal: AbortSignal): Promise<Waveform | 'missing'> {
  const response = await fetch(`${url}?peaks=1`, { signal });
  if (response.status === 404 || response.status === 410) return 'missing';
  if (!response.ok) throw new Error(`Waveform request failed: ${response.status}`);
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || !('rx' in data) || !('tx' in data) || !('duration' in data)
    || typeof data.duration !== 'number' || !Number.isFinite(data.duration) || data.duration <= 0) {
    throw new Error('Invalid recording waveform');
  }
  return { duration: data.duration, rx: strip(data.rx), tx: strip(data.tx) };
}

export function RecordingPlayer(props: PlayerProps) {
  const lastSeek = useRef<PlayerProps['seek']>();
  return <Player key={props.url} {...props} lastSeek={lastSeek} />;
}

function Player({ url, label, seek, compact, replay, onSave, lastSeek, markers, startedAt }: PlayerProps & { lastSeek: MutableRefObject<PlayerProps['seek']> }) {
  const { locale, messages: { consoleInspector: { rtp } } } = useI18n();
  const text = copy[locale];
  const audio = useRef<HTMLAudioElement>(null);
  const pending = useRef<Position>();
  const [waveform, setWaveform] = useState<Waveform | null>();
  const [missing, setMissing] = useState(!url);
  const [channel, setChannel] = useState<Channel>('stereo');
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<'playError' | 'saveError'>();

  useEffect(() => {
    const media = audio.current;
    if (!media) return;
    const controller = new AbortController();
    loadWaveform(url, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result === 'missing') setMissing(true);
      else setWaveform(result);
    }, () => {
      if (!controller.signal.aborted) setWaveform(null);
    });
    return () => {
      controller.abort();
      if (!media.paused) media.pause();
    };
  }, [url, missing]);

  function play(media: HTMLAudioElement) {
    setError(undefined);
    media.play().catch(reason => {
      if (reason.name === 'AbortError') return;
      setPlaying(false);
      setError('playError');
    });
  }

  function togglePlayback() {
    const media = audio.current!;
    if (pending.current) {
      pending.current.play = !playing;
      setPlaying(!playing);
    } else if (!playing) {
      play(media);
      return;
    }
    if (playing && !media.paused) media.pause();
  }

  function move(media: HTMLAudioElement, target: Position) {
    if (media.readyState < HTMLMediaElement.HAVE_METADATA) {
      pending.current = target;
      setPlaying(target.play);
      return;
    }
    pending.current = undefined;
    const seconds = Math.min(media.duration, Math.max(0, target.seconds));
    media.currentTime = seconds;
    setPosition(seconds);
    if (target.play && seconds < media.duration && media.paused) play(media);
    if (seconds === media.duration) setPlaying(false);
  }

  useEffect(() => {
    if (!replay && seek && seek !== lastSeek.current && audio.current) move(audio.current, { seconds: seek.seconds, play: true });
    lastSeek.current = seek;
  }, [seek, lastSeek, replay]);

  useEffect(() => {
    if (!replay && audio.current) audio.current.playbackRate = speed;
  }, [Boolean(replay), speed]);

  useEffect(() => {
    if (replay?.playing) setError(undefined);
  }, [replay?.playing]);

  useEffect(() => {
    if (duration > 0 && replay) replay.onDuration?.(duration);
  }, [duration, Boolean(replay)]);

  useEffect(() => {
    const media = audio.current;
    if (!replay || !media) return;
    const seconds = Math.max(0, Math.min(duration || Infinity, replay.seconds));
    const shouldPlay = replay.playing && replay.seconds >= 0 && duration > 0 && replay.seconds < duration;
    media.playbackRate = replay.speed;
    if (media.readyState < HTMLMediaElement.HAVE_METADATA) {
      pending.current = { seconds, play: shouldPlay };
      return;
    }
    pending.current = undefined;
    if (!shouldPlay || Math.abs(media.currentTime - seconds) > 0.25) media.currentTime = seconds;
    setPosition(seconds);
    if (!shouldPlay && !media.paused) media.pause();
    if (shouldPlay && media.paused && error !== 'playError') play(media);
  }, [replay?.seconds, replay?.playing, replay?.speed, duration, channel, error]);

  useEffect(() => {
    const media = audio.current;
    if (!replay || !media) return;
    return () => {
      pending.current = undefined;
      if (!media.paused) media.pause();
    };
  }, [Boolean(replay)]);

  function switchChannel(next: Channel) {
    const media = audio.current;
    if (!media || next === channel) return;
    pending.current ??= { seconds: media.currentTime, play: !media.paused };
    setChannel(next);
  }

  async function save() {
    if (!onSave) return;
    setSaving(true);
    setError(undefined);
    try {
      await onSave(url, channel);
    } catch {
      setError('saveError');
    } finally {
      setSaving(false);
    }
  }

  function jump(seconds: number) {
    if (replay) replay.onSeek(seconds);
    else move(audio.current!, { seconds, play: playing });
  }

  const length = waveform?.duration ?? duration;
  const cues = useMemo(() => {
    if (!length || startedAt == null || !markers?.length) return [];
    const end = startedAt + length * 1000;
    const result = [];
    for (const marker of mediaMarkers(markers)) {
      if (channel !== 'stereo' && channel !== marker.side) continue;
      const gap = marker.kind === 'gap';
      const until = marker.at + (gap ? marker.durationMs ?? 0 : 0);
      if (marker.at >= end || (marker.at < startedAt && until <= startedAt)) continue;
      const seconds = Math.max(0, marker.at - startedAt) / 1000;
      const left = `${seconds / length * 100}%`;
      const width = `${Math.max(0, Math.min(until, end) - Math.max(marker.at, startedAt)) / (end - startedAt) * 100}%`;
      result.push({ seconds, gap, left, width, side: marker.side, label: `${seconds.toFixed(3)} s · ${markerLabel(marker, locale)}` });
    }
    return result;
  }, [length, startedAt, markers, channel, locale]);

  if (missing) return <span role="status" className="font-sans text-xs text-destructive">{rtp.recordingError}</span>;

  const src = channel === 'stereo' ? url : `${url}?channel=${channel}`;
  const progress = length ? Math.min(1, position / length) : 0;
  const names = { stereo: text.stereo, rx: 'RX', tx: 'TX' };
  const heading = compact ? (channel === 'stereo' ? rtp.channels : text[channel]) : label;
  const saveLabel = text.save(names[channel]);
  const saveClass = 'h-7 cursor-pointer gap-1 rounded-md px-1.5 hover:bg-accent has-[>svg]:px-1.5';
  const saveContent = <><Download aria-hidden="true" className="size-3.5" /><span className="hidden @min-[19rem]/player:inline">WAV</span></>;
  const slider = length > 0 && <Slider className={waveform
    ? 'absolute inset-0 size-full cursor-pointer opacity-0 [&_[data-slot=slider-thumb]]:pointer-events-none'
    : 'cursor-pointer'}
    aria-label={text.seek} aria-valuetext={clock(position)} min={0} max={length} step={0.001} value={position}
    onValueChange={jump} />;
  const transport = <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 @min-[16rem]/player:flex @min-[19rem]/player:gap-2">
    {!replay ? <Button type="button" variant="ghost" size="icon" className="relative inline-grid cursor-pointer place-items-center rounded-full text-primary hover:bg-accent"
      aria-label={playing ? text.pause : text.play} title={playing ? text.pause : text.play} onClick={togglePlayback}>
      <svg aria-hidden="true" viewBox="0 0 40 40" className="absolute inset-0 size-full -rotate-90 fill-none stroke-current" strokeWidth="2">
        <circle cx="20" cy="20" r="19" opacity=".18" />
        <circle cx="20" cy="20" r="19" pathLength="1" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={1 - progress} />
      </svg>
      <span className="grid size-7 place-items-center rounded-full bg-primary text-primary-foreground">
        {playing ? <Pause aria-hidden="true" className="size-3.5 fill-current" /> : <Play aria-hidden="true" className="ml-0.5 size-3.5 fill-current" />}
      </span>
    </Button> : <span className="min-w-0 text-muted-foreground">{replayCopy[locale].audio}</span>}
    <div className="col-span-3 row-start-1 flex shrink-0 rounded-lg border border-border bg-muted p-0.5">
      {channels.map(side => <Button key={side} type="button" variant="ghost" size="xs" aria-pressed={side === channel} title={side === 'stereo' ? rtp.channels : text[side]}
        className="flex-1 cursor-pointer rounded-md px-1.5 text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-[var(--accent-text)] aria-pressed:shadow-xs"
        onClick={() => switchChannel(side)}>{names[side]}</Button>)}
    </div>
    {!replay && <SelectField className="h-7 w-auto min-w-0 cursor-pointer justify-self-center gap-1 bg-card px-1 py-0 text-xs tabular-nums @min-[16rem]/player:ml-auto" aria-label={text.speed} value={speed}
      onValueChange={value => setSpeed(Number(value))}>
      {rates.map(rate => <SelectOption key={rate} value={rate}>{rate}×</SelectOption>)}
    </SelectField>}
    {onSave ? <Button type="button" variant="outline" size="xs" className={saveClass} aria-label={saveLabel} title={saveLabel} disabled={saving} onClick={save}>{saveContent}</Button>
      : <Button asChild variant="outline" size="xs" className={saveClass} aria-label={saveLabel} title={saveLabel}>
          <a href={`${src}${channel === 'stereo' ? '?' : '&'}download=1`} download={`recording-${channel}.wav`}>{saveContent}</a>
        </Button>}
  </div>;
  return <div role="group" aria-label={label} className={cn('@container/player grid w-full min-w-0 font-sans text-xs', compact
    ? 'gap-y-1 @min-[42rem]/recordings:grid-cols-[20rem_minmax(0,1fr)] @min-[42rem]/recordings:gap-x-4'
    : 'gap-1.5')}>
    <audio ref={audio} aria-label={`${label} ${rtp.listen}`} preload="metadata" src={src}
      onLoadedMetadata={({ currentTarget: media }) => {
        setDuration(media.duration);
        media.playbackRate = replay?.speed ?? speed;
        if (pending.current) move(media, pending.current);
      }}
      onTimeUpdate={({ currentTarget }) => { if (!pending.current) setPosition(currentTarget.currentTime); }}
      onPlay={() => setPlaying(true)} onPause={() => { if (!pending.current) setPlaying(false); }}
      onEnded={() => setPlaying(false)} onError={() => setMissing(true)} />
    <div className="flex min-w-0 flex-col justify-center gap-1">
      {compact && transport}
      <div className="flex min-w-0 items-center justify-between gap-2">
        {error ? <span role="alert" className="text-destructive">{text[error]}</span> : <>
          <strong className="truncate font-medium" title={heading}>{heading}</strong>
          <span className="shrink-0 font-mono text-[11px] tabular-nums">{clock(position)} <span className="text-muted-foreground">/ {length ? clock(length) : '–:––'}</span></span>
        </>}
      </div>
    </div>
    <div className="grid min-w-0 content-center gap-1">
    <div className={cn('flex items-stretch gap-1.5', compact ? 'h-10' : 'h-12')}>
      {waveform ? <>
        <div className="grid grid-rows-2 items-center font-mono text-[11px] font-semibold">
          <span className="text-[var(--accent-text)]" title={text.rx}>RX</span>
          <span className="text-[var(--flow-success-text)]" title={text.tx}>TX</span>
        </div>
        <div className="relative grid min-w-0 flex-1 grid-rows-2 overflow-hidden rounded-md bg-muted focus-within:outline-2 focus-within:outline-ring">
          {sides.map(side => <svg key={side} aria-hidden="true" viewBox={waveform[side].viewBox} preserveAspectRatio="none"
            className={cn('size-full stroke-current', side === 'rx' ? 'text-primary' : 'text-[var(--flow-success)]', channel !== 'stereo' && channel !== side && 'opacity-30')}>
            <line x2="100%" vectorEffect="non-scaling-stroke" opacity="0.5" />
            <path d={waveform[side].path} />
          </svg>)}
          <div className="absolute inset-y-0 left-0 border-r-2 border-foreground bg-foreground/10" style={{ width: `${progress * 100}%` }} />
          {slider}
          {cues.map((cue, i) => <Button key={i} type="button" variant="ghost" size="custom" aria-label={cue.label} title={cue.label} tabIndex={-1}
            onClick={() => jump(cue.seconds)} style={{ left: cue.left, width: cue.width }}
            className={cn('absolute h-1/2 min-w-1.5 cursor-pointer rounded-none border-l-2 hover:bg-foreground/25',
              cue.side === 'rx' ? 'top-0' : 'bottom-0',
              cue.gap ? 'border-destructive bg-destructive/30' : 'border-dashed border-[var(--flow-event-ink)]')} />)}
        </div>
      </> : <div className="flex w-full flex-col items-center justify-center rounded-md bg-muted px-2 text-muted-foreground">
        <span role="status">{waveform === null ? text.waveformError : text.loading}</span>
        {waveform === null && slider}
      </div>}
    </div>
    {cues.length > 0 && <div className="flex min-w-0 items-center gap-2">
      {cues.some(cue => cue.gap) && <span className="shrink-0 border-l-2 border-destructive pl-1 text-destructive">{text.gap}</span>}
      <SelectField className="h-7 min-w-0 flex-1 cursor-pointer bg-card px-1 py-0 font-mono text-[11px]" aria-label={text.jump}
        value="" onValueChange={value => jump(cues[Number(value)].seconds)}>
        <SelectOption disabled value="">{text.jump} · {cues.length}</SelectOption>
        {cues.map((cue, i) => <SelectOption value={i} key={i}>{cue.label}</SelectOption>)}
      </SelectField>
    </div>}
    </div>
    {!compact && transport}
  </div>;
}
