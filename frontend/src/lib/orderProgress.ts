/** Where an order is on its way, in four steps (0 placed · 1 accepted · 2 on its way / ready · 3 done). */
export const ORDER_STEPS = ['placed', 'accepted', 'moving', 'done'] as const;

const STEP: Record<string, number> = {
  placed: 0,
  seller_accepted: 1, awaiting_courier_selection: 1, awaiting_fee_payment: 1, fee_verifying: 1,
  courier_assigned: 2, ready_for_pickup: 2, picked_up_by_courier: 2, out_for_delivery: 2, delivered: 2, disputed: 2,
  completed: 3, refunded: 3,
};
export const orderStep = (status: string): number => STEP[status] ?? 0;
