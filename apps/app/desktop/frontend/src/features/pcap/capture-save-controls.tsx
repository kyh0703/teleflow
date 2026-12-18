import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { System } from '@wailsio/runtime';
import { CircleDot, FileSearch, FolderOpen, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SelectField, SelectOption } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n/provider';
import queryClient from '@/lib/query-client';
import {
  LocalPCAPStatus,
  OpenLocalPCAPFolder,
  PreviewSavedPCAP,
  StartLocalPCAP,
  StopLocalPCAP,
} from '../../../bindings/teleflow/apps/app/desktop/app';
import type { Preview } from '../../../bindings/teleflow/internal/app/pcapimport/models';

const key = ['local-pcap'] as const;
export function useLocalPCAPStatus(poll: boolean) {
  return useQuery(
    {
      queryKey: key,
      queryFn: () => LocalPCAPStatus(),
      staleTime: Infinity,
      refetchInterval: poll ? (query) => (query.state.data?.active ? 1000 : false) : false,
      refetchIntervalInBackground: true,
    },
    queryClient,
  );
}
const sizes = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KiB`
      : `${(bytes / 1048576).toFixed(1)} MiB`;

export function CaptureIndicator() {
  const ko = useI18n().locale === 'ko';
  const { data } = useLocalPCAPStatus(true);
  const stop = useMutation(
    {
      mutationFn: () => Promise.resolve(StopLocalPCAP()),
      onSuccess: (status) => {
        queryClient.setQueryData(key, status);
      },
    },
    queryClient,
  );
  if (!data?.active) return null;
  return (
    <section
      aria-label={ko ? 'PCAP 기록 중' : 'Saving PCAP'}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-[var(--flow-failure-bg)] px-4 py-1.5 text-xs tabular-nums"
    >
      <strong className="flex items-center gap-2 text-destructive">
        <CircleDot aria-hidden="true" className="size-4" />
        {ko ? 'PCAP 기록 중' : 'Saving PCAP'}
      </strong>
      <span>
        UDP · {data.packets} pkt · {sizes(data.bytes)} · {Math.max(0, Math.ceil((data.endsAt - Date.now()) / 1000))} s
      </span>
      {data.dropped > 0 && (
        <span>
          {ko ? '누락' : 'Dropped'} {data.dropped}
        </span>
      )}
      {stop.isError && <span role="alert">{ko ? '기록 중지 실패' : 'Could not stop capture'}</span>}
      <Button
        size="xs"
        variant="destructive"
        className="ml-auto"
        disabled={stop.isPending}
        onClick={() => stop.mutate()}
      >
        <Square aria-hidden="true" className="size-3 fill-current" />
        {ko ? 'PCAP 중지' : 'Stop PCAP'}
      </Button>
    </section>
  );
}

export function CaptureSaveControls({
  onPreview,
  disabled = false,
}: {
  onPreview: (value: Preview) => void;
  disabled?: boolean;
}) {
  const ko = useI18n().locale === 'ko';
  const [consent, approve] = useState(false);
  const [seconds, setSeconds] = useState(60);
  const durationLabel = ko ? '기록 시간' : 'Capture duration';
  const status = useLocalPCAPStatus(false);
  const start = useMutation(
    {
      mutationFn: async () => StartLocalPCAP(seconds, consent),
      onSuccess: (value) => {
        queryClient.setQueryData(key, value);
        approve(false);
      },
    },
    queryClient,
  );
  const opened = useMutation(
    {
      mutationFn: async () => {
        const data = await PreviewSavedPCAP();
        if (!data) throw new Error('Missing capture');
        return data;
      },
      onSuccess: (preview) => onPreview(preview),
    },
    queryClient,
  );
  const folder = useMutation({ mutationFn: async () => OpenLocalPCAPFolder() }, queryClient);
  const data = status.data;
  const busy = disabled || start.isPending || opened.isPending;
  return (
    <section className="operator-panel flex h-full min-w-0 flex-col gap-3 p-4 text-xs">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="operator-section-title mr-auto flex items-center gap-2">
          <CircleDot aria-hidden="true" className="size-4 text-[var(--accent-text)]" />
          {ko ? '로컬 통화 PCAP 저장' : 'Save local calls as PCAP'}
        </h2>
        {System.IsDesktop() && (
          <Button size="xs" variant="ghost" disabled={folder.isPending} onClick={() => folder.mutate()}>
            <FolderOpen aria-hidden="true" />
            {ko ? '저장 폴더' : 'Capture folder'}
          </Button>
        )}
      </header>
      {data?.name && !data.active && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 p-2.5">
          <div className="mr-auto min-w-0 space-y-1">
            <p className="font-mono font-medium break-all select-text">{data.name}</p>
            <p className="text-muted-foreground tabular-nums">
              {data.packets} pkt · {sizes(data.bytes)}
              {!!data.dropped && <span className="text-[var(--flow-event-ink)]"> · {ko ? '누락' : 'Dropped'} {data.dropped}</span>}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="text-xs"
            disabled={busy || data.packets === 0 || data.error === 'write'}
            onClick={() => opened.mutate()}
          >
            <FileSearch aria-hidden="true" />
            {ko ? '저장한 PCAP 분석' : 'Analyze saved PCAP'}
          </Button>
          {data.error ? (
            <p className="basis-full text-destructive" role="alert">
              {data.error === 'limit'
                ? ko ? '용량 한도 도달' : 'Size limit reached'
                : ko ? '파일 쓰기 실패' : 'File write failed'}
            </p>
          ) : data.packets === 0 && (
            <p className="basis-full leading-5 text-muted-foreground">
              {ko ? '저장한 패킷이 없습니다. 이 앱의 UDP 트래픽을 확인하고 다시 기록하세요.' : 'No packets were saved. Check UDP traffic in this app and record again.'}
            </p>
          )}
        </div>
      )}
      {opened.isError && (
        <p role="alert" className="text-destructive">
          {ko
            ? '파일을 읽거나 분석할 수 없습니다. SIP 메시지 수집 여부와 파일 상태를 확인하세요.'
            : 'Check the capture file and whether SIP messages were collected.'}
        </p>
      )}
      <p className="leading-5 text-muted-foreground">
        {ko
          ? '이 앱에서 송수신한 UDP SIP·RTP·RTCP 본문을 저장합니다. IP·UDP 헤더는 소켓 주소로 재구성합니다. TCP·TLS·WS 신호와 다른 앱의 트래픽은 포함되지 않습니다. 최대 128 MiB입니다.'
          : 'Stores UDP SIP, RTP and RTCP payloads from this app with reconstructed IP/UDP headers. No TCP, TLS or WebSocket signaling or other apps. Limit: 128 MiB.'}
      </p>
      {data?.active ? (
        <p className="border-t pt-3 font-medium">
          {ko ? '상단에서 PCAP 기록을 중지한 뒤 저장된 파일을 분석할 수 있습니다.' : 'Use Stop PCAP above to finish recording and analyze the saved file.'}
        </p>
      ) : (
        <div className="mt-auto flex flex-wrap items-center gap-3 border-t pt-3">
          <label className="flex basis-full cursor-pointer items-start gap-2 leading-5">
            <Checkbox className="mt-0.5" checked={consent} disabled={busy} onCheckedChange={approve} />
            {ko
              ? '인증 정보와 음성이 포함될 수 있는 원본 저장 권한이 있습니다.'
              : 'I have permission to save raw packets that may contain credentials and audio.'}
          </label>
          <label className="mr-auto flex flex-wrap items-center gap-2 font-medium">
            {durationLabel}
            <SelectField
              className="h-8 w-auto bg-card px-2 text-xs"
              aria-label={durationLabel}
              value={seconds}
              disabled={busy}
              onValueChange={(value) => setSeconds(Number(value))}
            >
              {[30, 60, 180, 300, 600].map((n) => (
                <SelectOption key={n} value={n}>
                  {n < 60 ? `${n} s` : `${n / 60} min`}
                </SelectOption>
              ))}
            </SelectField>
          </label>
          <Button size="sm" variant={consent ? 'default' : 'outline'} disabled={!consent || busy || !status.isSuccess} onClick={() => start.mutate()}>
            <CircleDot aria-hidden="true" />
            {ko ? 'PCAP 시작' : 'Start PCAP'}
          </Button>
        </div>
      )}
      {status.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
          <span className="mr-auto">{ko ? '현재 기록 상태를 확인할 수 없습니다.' : 'Capture status is unavailable.'}</span>
          <Button size="sm" variant="outline" disabled={status.isFetching} onClick={() => void status.refetch()}>
            {ko ? '기록 상태 다시 확인' : 'Retry capture status'}
          </Button>
        </div>
      )}
      {(start.isError || folder.isError) && (
        <p role="alert" className="text-xs text-destructive">
          {ko ? '저장 폴더 권한 및 실행 권한을 확인하세요.' : 'Check capture directory permissions and your license.'}
        </p>
      )}
    </section>
  );
}
