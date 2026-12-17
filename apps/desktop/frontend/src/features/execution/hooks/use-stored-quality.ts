import { useQuery } from '@tanstack/react-query';
import { logApi } from '@/features/logs/api';
import queryClient from '@/lib/query-client';
import type { QualityIndex } from '../lib/call-evidence';

export function useStoredQuality(runId: string | undefined, ids: string[], enabled: boolean) {
  return useQuery({
    queryKey: ['run', runId, 'rtp', ids],
    enabled: enabled && !!runId && ids.length > 0,
    staleTime: 30_000,
    gcTime: 60_000,
    queryFn: async ({ signal }) => {
      const samples: QualityIndex = {};
      for (const id of ids) {
        signal.throwIfAborted();
        samples[`:${id}`] = await logApi.getCallRTP(runId!, id);
      }
      return samples;
    },
  }, queryClient);
}
