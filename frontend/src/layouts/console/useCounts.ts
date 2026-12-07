import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAdminDashboard, useCourierDashboard, useShopDashboard } from '@/lib/dashboards';
import type { RoleName } from '@/store/auth';

/** The live numbers on a console's menu items (what is waiting for the person). Each reuses the dashboard's own query. */
export function useCounts(role: RoleName): Record<string, number> {
  const admin = useQuery({ queryKey: ['admin', 'stats'], enabled: role === 'admin', refetchInterval: 15000, queryFn: async () => (await api.get<Record<string, number>>('/admin/stats')).data });
  const adminDash = useAdminDashboard({ enabled: role === 'admin' });
  const shop = useShopDashboard({ enabled: role === 'shop' });
  const courier = useCourierDashboard({ enabled: role === 'delivery' });
  const requests = useQuery({ queryKey: ['d-requests'], enabled: role === 'delivery', refetchInterval: 15000, queryFn: async () => (await api.get<unknown[]>('/delivery/requests')).data });
  if (role === 'admin') return { ...(admin.data ?? {}), support_open: adminDash.data?.support_open ?? 0 };
  if (role === 'shop') return { new: shop.data?.orders_by_status?.placed ?? 0, lowStock: shop.data?.low_stock?.length ?? 0 };
  if (role === 'delivery') return { requests: requests.data?.length ?? 0, rules: courier.data && !courier.data.rules_acknowledged ? 1 : 0 };
  return {};
}
