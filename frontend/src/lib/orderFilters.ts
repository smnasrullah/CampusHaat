/** The order list's filters. "Needs you" depends on which side of the order the reader is on. */
export const ORDER_FILTERS = ['all', 'action', 'progress', 'completed', 'cancelled'] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number];

const WAITING_ON: Record<'buyer' | 'seller' | 'courier', string[]> = {
  buyer: ['awaiting_courier_selection', 'awaiting_fee_payment', 'delivered', 'ready_for_pickup'],
  seller: ['placed', 'seller_accepted', 'ready_for_pickup'],
  courier: ['courier_assigned', 'picked_up_by_courier', 'out_for_delivery'],
};
const CANCELLED = ['cancelled', 'seller_rejected', 'refunded'];

export const isClosed = (status: string) => status === 'completed' || CANCELLED.includes(status);

export function matchesFilter(status: string, filter: OrderFilter, as: keyof typeof WAITING_ON): boolean {
  if (filter === 'action') return WAITING_ON[as].includes(status);
  if (filter === 'progress') return !isClosed(status);
  if (filter === 'completed') return status === 'completed';
  if (filter === 'cancelled') return CANCELLED.includes(status);
  return true;
}
