export interface Notice { id: string; type: string; payload: Record<string, string>; read: boolean; created_at: string }

/** Where a notification leads. Only ever a path of this app, built from ids. */
export function notificationLink({ type, payload }: Pick<Notice, 'type' | 'payload'>): string {
  const id = (v: string | undefined) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const order = id(payload.order_id), contract = id(payload.contract_id), posting = id(payload.posting_id);
  if (type === 'payout_paid' || type === 'payout_account_changed' || type === 'earning_released') return '/app/wallet';
  if (type.startsWith('kyc_')) return '/app/kyc'; // leads each account type to its own NID / onboarding page
  if ((type === 'role_approved' || type === 'role_rejected') && (payload.role === 'delivery' || payload.role === 'shop')) return `/${payload.role}`;
  if (type === 'email_claim_filed') return '/app/settings/sessions?add=email_otp';
  if (order) return `/app/orders/${order}`;
  if (contract) return `/app/contracts/${contract}`;
  if (posting) return `/jobs/${posting}`;
  return '/app';
}
