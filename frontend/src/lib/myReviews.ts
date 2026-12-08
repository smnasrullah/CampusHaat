import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** A review this account wrote or received. `other_name` is the other person; `about` the order number or job title. */
export interface MyReview {
  id: string; context: 'order' | 'delivery' | 'contract'; context_id: string; rating: number; comment: string | null;
  other_name: string; reviewee_role: string; about: string; created_at: string;
}

export const useMyReviews = (received = false) => useQuery({
  queryKey: ['my-reviews', received],
  queryFn: async () => (await api.get<MyReview[]>('/reviews/mine', received ? { params: { received: true } } : undefined)).data,
});
