import type { Order } from '@/lib/api';

export interface ShopOrder extends Order { buyer_first_name: string }
export interface ShopQueueData { orders: ShopOrder[]; accept_within_minutes: number }
