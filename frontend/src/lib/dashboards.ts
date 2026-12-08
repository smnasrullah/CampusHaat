/** The console summaries (GET /dashboard/* and /admin/dashboard). Money arrives as text with two places. */
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface DayValue { date: string; value: string }
export interface UserDashboard {
  counts: { active_orders: number; listings_active: number; posts_open: number; contracts_active: number; to_accept: number; to_pay: number; to_choose_courier: number; proposals_waiting: number; listings_attention: number };
  selling: { id: string; title: string; price: string; quantity: number; views: number }[];
  jobs: { id: string; title: string; proposals: number; new_proposals: number }[];
  active_orders: { id: string; order_no: string; status: string; as: 'buyer' | 'seller'; items_total: string; created_at: string }[];
  money_by_month: { month: string; bought: string; sold: string }[];
  recent: { order_id: string; order_no: string; status: string; at: string }[];
}
export interface ShopDashboard {
  orders_by_status: Record<string, number>;
  low_stock_limit: number;
  low_stock: { id: string; title: string; quantity: number }[];
  low_stock_count: number;
  listings_active: number;
  sales_by_day: DayValue[];
  sales_30d: string;
  orders_30d: number;
  top_listings: { id: string; title: string; units: number; revenue: string }[];
}
export interface CourierDashboard {
  available: boolean; rating: number; rating_count: number; completed_count: number;
  rules_acknowledged: boolean; rules_current: number;
  steps: { identity: string; approval: string };
  active_job: { id: string; order_no: string; status: string } | null;
  earnings_by_week: { week: string; value: string }[];
  earned: string; paid: string; pending: string;
}
export interface AdminDashboard {
  signups_by_day: { date: string; user: number; delivery: number; shop: number }[];
  kyc_queue: { count: number; oldest_hours: number | null; median_hours: number | null };
  orders_by_status: Record<string, number>;
  gmv_by_day: DayValue[]; gmv_30d: string; gmv_total: string;
  fees: { collected: string; paid_to_couriers: string };
  reports_open: number; support_open: number;
}

const poll = 30_000;
const summary = <T,>(key: string, url: string) => (o: { enabled?: boolean } = {}) => useQuery({ queryKey: ['dashboard', key], enabled: o.enabled ?? true, queryFn: async () => (await api.get<T>(url)).data, refetchInterval: poll });
export const useUserDashboard = summary<UserDashboard>('user', '/dashboard/user');
export const useShopDashboard = summary<ShopDashboard>('shop', '/dashboard/shop');
export const useCourierDashboard = summary<CourierDashboard>('delivery', '/dashboard/delivery');
export const useAdminDashboard = summary<AdminDashboard>('admin', '/admin/dashboard');

export const toNumber = (v: string | number) => Number(v);
/** Sum of a series, for a sparkline's caption. */
export const total = (rows: { value: string }[]) => rows.reduce((s, r) => s + Number(r.value), 0);
