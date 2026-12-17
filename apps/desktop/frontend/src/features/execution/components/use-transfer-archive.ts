import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { logApi } from '@/features/logs/api';
import { storedTrace } from '@/features/logs/components/stored-sip';
import queryClient from '@/lib/query-client';
import type { MediaIndex } from '../lib/call-evidence';
import type { ActionLog } from '../types/execution';

export function useTransferArchive(runId: string | undefined, messages: ActionLog[], logs: ActionLog[], media?: MediaIndex) {
  const query = useInfiniteQuery({
    queryKey: ['run', runId, 'transfer-trace'],
    enabled: Boolean(runId),
    gcTime: 0,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const page = await logApi.queryEvents(runId!, { sipOnly: true, includeAudio: true, after: pageParam, limit: 500 });
      signal.throwIfAborted();
      return { ...storedTrace(page.events), next: page.next };
    },
    getNextPageParam: page => page.next || undefined,
  }, queryClient);
  const data = useMemo(() => {
    if (!runId || !query.data) return;
    const sipMessages: ActionLog[] = [];
    const actionLogs: ActionLog[] = [];
    const savedMedia: MediaIndex = {};
    const seen = new Set<number>();
    for (const page of query.data.pages) {
      for (const log of page.sipMessages) {
        sipMessages.push(log);
        seen.add(log.sequence!);
      }
      for (const log of page.actionLogs) {
        actionLogs.push(log);
        seen.add(log.sequence!);
      }
      Object.assign(savedMedia, page.savedMedia);
    }
    for (const log of messages) if (!seen.has(log.sequence!)) sipMessages.push(log);
    for (const log of logs) if (!seen.has(log.sequence!)) actionLogs.push(log);
    for (const key in media) {
      if (!savedMedia[key] || media[key].timestamp > savedMedia[key].timestamp) savedMedia[key] = media[key];
    }
    return { sipMessages, actionLogs, savedMedia };
  }, [query.data, runId, messages, logs, media]);
  return { data, loading: query.isFetching, error: query.isError, more: query.hasNextPage,
    load: () => query.hasNextPage ? void query.fetchNextPage() : void query.refetch() };
}
