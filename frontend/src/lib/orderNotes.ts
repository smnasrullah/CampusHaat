/** The order timeline's notes: the system writes a few fixed English ones (said here in the reader's language),
 *  people write their own (shown as written). Mirrors the notes in backend services/order_service.py and money. */
import type { TFunction } from 'i18next';
import { taka } from '@/i18n';

const FIXED: Record<string, string> = {
  'buyer changed courier': 'courierChanged',
  'auto-completed': 'autoCompleted',
  'not paid in time': 'unpaid',
  'payment verified': 'paymentVerified',
  'dispute resolved: completed': 'disputeCompleted',
  'handoff: code': 'handoffCode',
};
const GATEWAY: Record<string, string> = { 'checkout started': 'gatewayStarted', 'payment not completed': 'gatewayFailed', 'payment confirmed': 'gatewayConfirmed' };

export function noteText(note: string | null, t: TFunction): string | null {
  if (!note || /^offer [0-9a-f-]{36}$/.test(note)) return null; // older rows kept the offer's internal id
  if (FIXED[note]) return t(`order.note.${FIXED[note]}`);
  const gateway = /^(bkash|nagad) (checkout started|payment not completed|payment confirmed)$/.exec(note);
  if (gateway) return t(`order.note.${GATEWAY[gateway[2]]}`, { method: gateway[1] === 'bkash' ? 'bKash' : 'Nagad' });
  const without = /^handoff: no code: (.*)$/s.exec(note);
  if (without) return t('order.note.handoffNoCode', { reason: without[1] });
  const completed = /^dispute resolved: completed — (.*)$/s.exec(note);
  if (completed) return t('order.note.disputeCompletedWhy', { reason: completed[1] });
  const rejected = /^payment rejected: (.*)$/s.exec(note);
  if (rejected) return t('order.note.paymentRejected', { reason: rejected[1] });
  const refund = /^refund ([\d.]+) approved$/.exec(note);
  if (refund) return t('order.note.refundApproved', { amount: taka(refund[1]) });
  return note;
}
