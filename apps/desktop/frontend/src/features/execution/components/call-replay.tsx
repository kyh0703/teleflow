import { Pause, Play, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import type { CallRTPPoint } from '@/features/logs/api';
import { useI18n } from '@/lib/i18n/provider';
import { replaySpeeds } from '../hooks/use-call-replay';
import { redactSip } from '../lib/redact-sip';
import { formatTime, type TimelineGroup } from './execution-timeline-model';

export const replayCopy = {
  en: { open: 'Replay call', title: 'Call replay', start: 'Start replay', pause: 'Pause replay', stop: 'Stop replay', close: 'Close replay',
    seek: 'Replay position', speed: 'Replay speed', fault: 'Jump to first fault', samples: 'Replay RTP samples', empty: 'No RTP samples at this position',
    loading: 'Loading stored RTP samples…', failed: 'Could not load stored RTP samples', retry: 'Retry', loss: 'Loss', jitter: 'Jitter', audio: 'Recording follows replay' },
  ko: { open: '통화 다시 보기', title: '통화 다시 보기', start: '다시 보기 시작', pause: '다시 보기 일시 정지', stop: '다시 보기 정지', close: '다시 보기 닫기',
    seek: '다시 보기 위치', speed: '다시 보기 속도', fault: '첫 이상 지점으로 이동', samples: '다시 보기 RTP 샘플', empty: '이 시점에 RTP 샘플이 없습니다',
    loading: '저장된 RTP 샘플 불러오는 중…', failed: '저장된 RTP 샘플을 불러오지 못했습니다', retry: '다시 시도', loss: '손실', jitter: '지터', audio: '녹취가 다시 보기와 동기화됩니다' },
};

interface ControlsProps {
  at: number;
  offset: number;
  duration: number;
  speed: number;
  playing: boolean;
  faultAt?: number;
  onStart: () => void;
  onPause: () => void;
  onStop: () => void;
  onClose: () => void;
  onSeek: (offset: number) => void;
  onSpeed: (speed: number) => void;
  onFault: () => void;
}

export function CallReplayControls(props: ControlsProps) {
  const { locale } = useI18n();
  const text = replayCopy[locale];
  const style = 'h-7 rounded bg-transparent hover:bg-accent';
  return <section aria-label={text.title} className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2 text-xs">
    <strong>{text.title}</strong>
    <Button type="button" variant="outline" size="xs" className={style} aria-label={props.playing ? text.pause : text.start} onClick={props.playing ? props.onPause : props.onStart}>
      {props.playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
    </Button>
    <Button type="button" variant="outline" size="xs" className={style} aria-label={text.stop} onClick={props.onStop}><Square className="size-3.5" /></Button>
    <Slider className="min-w-24 flex-1" min={0} max={props.duration} step={1} value={props.offset} aria-label={text.seek} aria-valuetext={formatTime(props.at)}
      disabled={!props.duration} onValueChange={props.onSeek} />
    <time className="font-mono tabular-nums">{formatTime(props.at)}</time>
    <SelectField aria-label={text.speed} className="h-7 w-auto gap-1 rounded bg-card px-1 py-0 text-xs" value={props.speed} onValueChange={value => props.onSpeed(Number(value))}>
      {replaySpeeds.map(speed => <SelectOption key={speed} value={speed}>{speed}×</SelectOption>)}
    </SelectField>
    <Button type="button" variant="outline" size="xs" className={style} disabled={props.faultAt == null} onClick={props.onFault}>{text.fault}</Button>
    <Button type="button" variant="outline" size="xs" className={style} aria-label={text.close} onClick={props.onClose}><X className="size-3.5" /></Button>
  </section>;
}

export function ReplayRTPSamples({ points, group, loading, failed, onRetry, onSeek }: {
  points: CallRTPPoint[]; group: TimelineGroup; loading: boolean; failed: boolean | undefined; onRetry: () => void; onSeek: (at: number) => void;
}) {
  const { locale } = useI18n();
  const text = replayCopy[locale];
  return <section aria-label={text.samples} className="max-h-40 shrink-0 overflow-auto border-b px-3 py-2 text-xs">
    <h3 className="font-semibold">{text.samples}</h3>
    {failed ? <p role="alert">{text.failed} <Button type="button" variant="link" size="custom" className="text-xs underline" onClick={onRetry}>{text.retry}</Button></p>
      : loading ? <p role="status">{text.loading}</p> : !points.length ? <p role="status" className="text-muted-foreground">{text.empty}</p>
      : <ol className="space-y-1 font-mono tabular-nums">{points.map((point, index) => <li key={`${point.instanceId}:${point.at}:${index}`}>
        <Button type="button" variant="ghost" size="custom" className="block w-full rounded px-1 text-left text-xs font-normal whitespace-normal hover:bg-accent" onClick={() => onSeek(point.at)}>
          <time>{formatTime(point.at)}</time> · {redactSip(group.lanes.find(lane => lane.id === point.instanceId)?.label || point.instanceId)} · {text.loss} {point.lossPercent == null ? '—' : `${point.lossPercent}%`} · {text.jitter} {point.jitterMs == null ? '—' : `${point.jitterMs} ms`} · MOS {point.mos ?? '—'}
        </Button>
      </li>)}</ol>}
  </section>;
}
