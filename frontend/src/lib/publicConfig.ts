import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** GET /public/config: the few settings every page may read, signed in or not (no secrets). */
export interface PublicConfig { feedback_form_url: string | null }

export function usePublicConfig() {
  return useQuery({ queryKey: ['public-config'], queryFn: async () => (await api.get<PublicConfig>('/public/config')).data, staleTime: 30 * 60_000, retry: 1 });
}
