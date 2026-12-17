import { QueryClient } from '@tanstack/react-query';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'always',
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      throwOnError: false,
    },
    mutations: {
      networkMode: 'always',
      retry: false,
      gcTime: 0,
      throwOnError: false,
    },
  },
});

export async function runTransientMutation<T>(mutationKey: readonly string[], mutationFn: () => Promise<T>) {
  const cache = queryClient.getMutationCache();
  const request = cache.build(queryClient, { mutationKey, mutationFn, gcTime: Infinity });
  try {
    return await request.execute(undefined);
  } finally {
    cache.remove(request);
  }
}

export default queryClient;
