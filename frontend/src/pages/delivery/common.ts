/** What the delivery screens share: the courier's own record, the live requests and area names. */
import '@/i18n/courier';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, errorMessage, type CourierRequest } from '@/lib/api';
import { useDistricts, useLocalName } from '@/lib/hooks';
import { toast } from '@/lib/toast';

export interface CourierMe {
  available: boolean; on_duty: boolean; rating: number; completed_count: number; vehicle: string; base_area_id: string; service_area_ids: string[];
  work_days: number[]; work_start: string | null; work_end: string | null; rules_version_ack: number; rules_version_current: number;
}
export type OfferState = 'sent' | 'selected' | 'not_picked' | 'withdrawn' | 'closed';
export interface MyOffer { id: string; fee: string; eta_minutes: number; note: string | null; state: OfferState }
export type OpenRequest = CourierRequest & {
  categories: { name_en: string; name_bn: string | null }[];
  my_offer: MyOffer | null;
  fee_hint: { low: string; high: string } | null;
};
export interface OfferRow extends MyOffer { order_id: string; order_no: string; pickup_area_id: string | null; drop_area_id: string | null; items: { title_snapshot: string; quantity: number }[]; created_at: string }

export const STATE_TONE: Record<OfferState, 'primary' | 'success' | 'muted'> = { sent: 'primary', selected: 'success', not_picked: 'muted', withdrawn: 'muted', closed: 'muted' };

export const useCourier = () => useQuery({ queryKey: ['courier-me'], queryFn: async () => (await api.get<CourierMe>('/delivery/me')).data });
export const useRequests = () => useQuery({ queryKey: ['d-requests'], queryFn: async () => (await api.get<OpenRequest[]>('/delivery/requests')).data, refetchInterval: 15000 });
export const rulesPending = (m?: CourierMe) => !!m && m.rules_version_current > m.rules_version_ack;

/** On / off for new requests. */
export function useAvailability() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: boolean) => api.post('/delivery/availability', null, { params: { available: v } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['courier-me'] }); void qc.invalidateQueries({ queryKey: ['d-requests'] }); },
    onError: (e) => toast.error(errorMessage(e, t)),
  });
}

export function useWithdraw() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => api.delete(`/delivery/offers/${id}`),
    onSuccess: () => toast.success(t('courier.offer.withdrawn')),
    onError: (e) => toast.error(errorMessage(e, t)),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['d-requests'] }); void qc.invalidateQueries({ queryKey: ['d-offers'] }); },
  });
}

export function useAreaName() {
  const districts = useDistricts().data ?? [];
  const local = useLocalName();
  return (id: string | null) => local(districts.find((d) => d.id === id)) || '—';
}
