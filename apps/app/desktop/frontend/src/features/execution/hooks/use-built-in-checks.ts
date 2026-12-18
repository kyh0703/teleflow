import { useQuery } from '@tanstack/react-query';
import queryClient from '@/lib/query-client';
import { ListBuiltInChecks } from '../../../../bindings/teleflow/apps/app/desktop/app';

export function useBuiltInChecks(enabled = true) {
  const catalog = useQuery({
    queryKey: ['built-in-checks'],
    enabled,
    staleTime: Infinity,
    queryFn: async () => {
      const entries = await ListBuiltInChecks();
      return new Map(entries.map(({ scenarioId, expectations }) => [scenarioId, expectations.join('\n')]));
    },
  }, queryClient);
  return catalog.isError ? null : catalog.data;
}
