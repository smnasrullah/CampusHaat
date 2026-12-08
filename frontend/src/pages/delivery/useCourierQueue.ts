/** The queued steps of the signed-in courier, and sending them. */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { api, type Order } from '@/lib/api';
import { courierQueue, type CourierStep, type QueueApi, type Tap } from '@/lib/courierQueue';
import { useAuth } from '@/store/auth';

export function useCourierQueue() {
  const userId = useAuth((s) => s.me?.id) ?? '';
  const qc = useQueryClient();
  const pending = useSyncExternalStore(courierQueue.subscribe, () => courierQueue.pending(userId));
  const conflicts = useSyncExternalStore(courierQueue.subscribe, () => courierQueue.conflicts(userId));

  const flush = useCallback(() => {
    if (!userId || !courierQueue.pending(userId).length) return Promise.resolve();
    const server: QueueApi = {
      send: async (tap: Tap) => {
        const body = tap.step === 'delivered' ? (tap.code ? { code: tap.code } : { no_code_reason: tap.reason }) : undefined;
        const { data } = await api.post<Order>(`/orders/${tap.orderId}/courier/${tap.step}`, body);
        qc.setQueryData(['order', tap.orderId], data); // no flash of the old step while it is read again
      },
      order: async (id) => (await api.get<Order>(`/orders/${id}`)).data,
    };
    return courierQueue.flush(userId, server).then(() => {
      for (const key of [['order'], ['orders'], ['d-jobs'], ['dashboard']]) void qc.invalidateQueries({ queryKey: key });
    });
  }, [userId, qc]);

  const tap = useCallback((orderId: string, step: CourierStep, proof: Pick<Tap, 'code' | 'reason'> = {}) => {
    courierQueue.add(userId, { orderId, step, ...proof });
    void flush();
  }, [userId, flush]);

  const dismiss = useCallback((orderId: string) => courierQueue.dismiss(userId, orderId), [userId]);
  return { pending, conflicts, tap, flush, dismiss };
}
