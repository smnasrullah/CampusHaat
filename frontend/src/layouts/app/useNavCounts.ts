import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAdminDashboard, useCourierDashboard, useShopDashboard, useUserDashboard } from '@/lib/dashboards';
import { useUnreadMessages, useUnreadNotifications } from '@/lib/realtime';
import type { AccountType } from '@/store/auth';

/** The live numbers on the menu items of an account type (what is waiting for the person); keys are navConfig `badge`s.
 *  Each reuses its dashboard's own query, so no number is fetched twice. */
export function useNavCounts(type: AccountType): Record<string, number> {
  const messages = useUnreadMessages();
  const notifications = useUnreadNotifications();
  const admin = useQuery({ queryKey: ['admin', 'stats'], enabled: type === 'admin', refetchInterval: 15000, queryFn: async () => (await api.get<Record<string, number>>('/admin/stats')).data });
  const adminDash = useAdminDashboard({ enabled: type === 'admin' });
  const shop = useShopDashboard({ enabled: type === 'shop' });
  const courier = useCourierDashboard({ enabled: type === 'delivery' });
  const user = useUserDashboard({ enabled: type === 'user' });
  const requests = useQuery({ queryKey: ['d-requests'], enabled: type === 'delivery', refetchInterval: 15000, queryFn: async () => (await api.get<unknown[]>('/delivery/requests')).data });
  if (type === 'admin') return { messages, notifications, ...(admin.data ?? {}), support_open: adminDash.data?.support_open ?? 0 };
  if (type === 'shop') return { messages, notifications, new: shop.data?.orders_by_status?.placed ?? 0, lowStock: shop.data?.low_stock?.length ?? 0 };
  if (type === 'delivery') return { messages, notifications, requests: requests.data?.length ?? 0, rules: courier.data && !courier.data.rules_acknowledged ? 1 : 0 };
  return { messages, notifications, ...userBadges(user.data?.counts) };
}

/** A student is buyer and seller: what waits on the buyer goes on My orders, what waits on the seller on Sales orders. */
export function userBadges(c: { to_accept?: number; to_pay?: number; to_choose_courier?: number } | undefined): { orders: number; sales: number } {
  return { orders: (c?.to_pay ?? 0) + (c?.to_choose_courier ?? 0), sales: c?.to_accept ?? 0 };
}
