import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** A review this account wrote. `about` is the order number or the job's title. */
export interface MyReview {
  id: string; context: 'order' | 'delivery' | 'contract'; context_id: string; rating: number; comment: string | null;
  reviewee_name: string; reviewee_role: string; about: string; created_at: string;
}

export const useMyReviews = () => useQuery({ queryKey: ['my-reviews'], queryFn: async () => (await api.get<MyReview[]>('/reviews/mine')).data });
