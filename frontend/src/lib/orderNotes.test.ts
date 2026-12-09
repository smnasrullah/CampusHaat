// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { noteText } from './orderNotes';

const t = ((key: string, opts?: Record<string, string>) => `${key}${opts ? ` ${Object.values(opts).join('|')}` : ''}`) as never;

describe('order timeline notes', () => {
  it('hides internal ids left in old rows', () => {
    expect(noteText('offer a1faff8a-3d6d-43aa-86f1-476f23bc86a9', t)).toBeNull();
    expect(noteText(null, t)).toBeNull();
  });
  it("says the system's own notes in the reader's language", () => {
    expect(noteText('auto-completed', t)).toBe('order.note.autoCompleted');
    expect(noteText('bkash payment confirmed', t)).toBe('order.note.gatewayConfirmed bKash');
    expect(noteText('payment rejected: wrong amount', t)).toBe('order.note.paymentRejected wrong amount');
    expect(noteText('dispute resolved: completed', t)).toBe('order.note.disputeCompleted');
    expect(noteText('dispute resolved: completed — photo shows the handover', t)).toBe('order.note.disputeCompletedWhy photo shows the handover');
    expect(noteText('refund 60.00 approved', t)).toBe('order.note.refundApproved ৳৬০');
  });
  it('leaves what a person wrote as it is', () => {
    expect(noteText('The book has missing pages', t)).toBe('The book has missing pages');
  });
});
