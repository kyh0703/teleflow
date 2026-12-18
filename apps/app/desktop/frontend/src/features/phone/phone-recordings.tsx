import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { AudioLines, FileAudio, ListTree, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import { RecordingShelf } from '../execution/components/recording-shelf';
import { useExecutionStore } from '../execution/store/execution-store';
import { trafficKey } from '../execution/lib/rtp-traffic';
import { redactSip } from '../execution/lib/redact-sip';
import { logApi } from '../logs/api';
import { openRunLog, useRunLogStore } from '../logs/store/run-log-store';
import { phoneScenario } from './phone-session';

export function PhoneRecordings({ preferred, cue }: { preferred?: string; cue?: { id: string; seconds: number } }) {
  const { locale } = useI18n();
  const ko = locale === 'ko';
  const revision = useRunLogStore((s) => s.revision);
  const live = useExecutionStore((s) => s.activeScenarioId === phoneScenario);
  const runId = useExecutionStore((s) => s.logRunId);
  const tracks = useExecutionStore(
    useShallow((s) =>
      live
        ? Object.values(s.rtpTraffic).filter(
            (t) => t.recording === 'ready' && t.recordingUrl && t.recordingStartedAt != null,
          )
        : [],
    ),
  );
  const [choice, setChoice] = useState<{ session: string; clip: string; cue: typeof cue }>();
  const manual = choice?.cue === cue ? choice : undefined;
  const history = useInfiniteQuery({
    queryKey: ['phone-recordings', revision, runId, live],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => logApi.listRuns({ scenarioId: phoneScenario, before: pageParam, limit: 30 }),
    getNextPageParam: (page) => page.next || undefined,
  });
  const sessions = useMemo(
    () => history.data?.pages.flatMap((page) => page.runs).filter((run) => !live || run.id !== runId) ?? [],
    [history.data, live, runId],
  );
  const selected = sessions.find((run) => run.id === manual?.session) ?? (live ? undefined : sessions[0]);
  const detail = useQuery({
    queryKey: ['phone-session', selected?.id, revision],
    enabled: !!selected,
    queryFn: () => logApi.getRun(selected!.id),
    gcTime: 0,
  });
  const recordings = useMemo(
    () =>
      selected
        ? (detail.data?.recordings ?? [])
        : tracks
            .map((t) => ({
              id: trafficKey(t.instanceId, t.sipCallId),
              instanceId: t.instanceId,
              instanceLabel: t.instanceLabel,
              sipCallId: t.sipCallId,
              startedAt: t.recordingStartedAt!,
              url: t.recordingUrl,
            }))
            .sort((a, b) => b.startedAt - a.startedAt),
    [detail.data, selected, tracks],
  );
  const chosen =
    recordings.find((r) => r.id === (manual?.clip ?? cue?.id)) ??
    recordings.find((r) => r.instanceId === preferred) ??
    recordings[0];
  function setClip(clip: string) {
    setChoice({ session: selected?.id ?? '', clip, cue });
  }
  const failed = history.isError || detail.isError;
  const loading = history.isFetching || detail.isFetching;
  const currentId = selected?.id ?? (live ? runId : undefined);
  return (
    <section aria-label={ko ? '소프트폰 녹취' : 'Phone recordings'} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3.5">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="operator-section-title mr-auto">{ko ? '소프트폰 녹취' : 'Phone recordings'}</h2>
          {recordings.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {ko ? 'RX · 수신 (왼쪽) / TX · 송신 (오른쪽)' : 'RX · Received (left) / TX · Sent (right)'}
            </p>
          )}
        </header>
        <div className="flex flex-wrap items-center gap-1.5">
          <SelectField size="sm" className="flex-[1_1_12rem] text-xs"
            aria-label={ko ? '소프트폰 실행' : 'Phone session'}
            disabled={!live && !sessions.length}
            value={selected?.id ?? ''}
            onValueChange={(session) => setChoice({ session, clip: '', cue })}
          >
            {!live && !sessions.length && (
              <SelectOption value="">
                {loading ? (ko ? '불러오는 중…' : 'Loading…') : ko ? '저장된 실행 없음' : 'No saved sessions'}
              </SelectOption>
            )}
            {live && <SelectOption value="">{ko ? '현재 실행' : 'Current session'}</SelectOption>}
            {sessions.map((run) => (
              <SelectOption key={run.id} value={run.id}>
                {new Date(run.startedAt).toLocaleString(locale)} · {run.id.slice(0, 8)}
              </SelectOption>
            ))}
          </SelectField>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={ko ? '녹취 새로고침' : 'Refresh recordings'}
            disabled={loading}
            onClick={() => {
              void history.refetch();
              if (selected) void detail.refetch();
            }}
          >
            <RefreshCw className={loading ? 'animate-spin' : ''} />
          </Button>
          {history.hasNextPage && (
            <Button size="sm" variant="outline" disabled={loading} onClick={() => void history.fetchNextPage()}>
              {ko ? '이전 실행 더 보기' : 'Older sessions'}
            </Button>
          )}
          {currentId && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => openRunLog({ runId: currentId, sipCallId: chosen?.sipCallId })}
            >
              <ListTree aria-hidden />
              {ko ? '실행 로그' : 'Run log'}
            </Button>
          )}
        </div>
        {loading && !recordings.length && (
          <p role="status" className="py-2 text-xs text-muted-foreground">
            {ko ? '녹취를 불러오는 중…' : 'Loading recordings…'}
          </p>
        )}
        {failed ? (
          <p role="alert" className="text-sm text-destructive">
            {ko ? '녹취 목록을 불러오지 못했습니다.' : 'Could not load recordings.'}
          </p>
        ) : (
          !loading &&
          !recordings.length && (
            <div className="m-auto max-w-sm space-y-2 py-4 text-center text-sm">
              <FileAudio aria-hidden className="mx-auto size-7 text-muted-foreground" />
              <p className="font-medium">{ko ? '이 실행에 녹취가 없습니다.' : 'No recordings in this session.'}</p>
              <p className="text-xs leading-5 text-muted-foreground">
                {ko
                  ? '등록 전 통화 녹취를 선택하세요. 녹취는 통화 종료 후 재생할 수 있습니다.'
                  : 'Enable recording before registration. Playback is available after hangup.'}
              </p>
            </div>
          )
        )}
        {recordings.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center gap-2 border-b px-2.5 pb-2 text-xs text-muted-foreground">
              <span className="mr-auto">{ko ? `녹취 ${recordings.length}건` : `Recordings · ${recordings.length}`}</span>
              <span>{ko ? '녹취 시작' : 'Started'}</span>
            </div>
            {recordings.map((item) => (
              <Button
                type="button"
                variant="ghost"
                key={item.id}
                aria-pressed={chosen === item}
                className="flex h-auto w-full min-w-0 items-center gap-2 rounded-lg py-2 text-left text-xs aria-pressed:bg-accent aria-pressed:text-[var(--accent-text)]"
                onClick={() => setClip(item.id)}
              >
                <AudioLines aria-hidden />
                <strong className="max-w-[35%] truncate">{redactSip(item.instanceLabel || item.instanceId)}</strong>
                <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={redactSip(item.sipCallId)}>
                  {redactSip(item.sipCallId)}
                </span>
                <time className="shrink-0 tabular-nums">{new Date(item.startedAt).toLocaleTimeString(locale)}</time>
              </Button>
            ))}
          </div>
        )}
      </div>
      {chosen && (
        <RecordingShelf
          key={selected?.id ?? 'live'}
          archiveRunId={selected?.id}
          recordings={recordings}
          recordingId={chosen.id}
          onSelect={setClip}
          cue={!manual && !selected ? cue : undefined}
        />
      )}
    </section>
  );
}
