import { describe, expect, it } from 'vitest';
import { notificationLink } from './notificationLink';

const id = '123e4567-e89b-12d3-a456-426614174000';

describe('notificationLink', () => {
  it('opens the thing the notice is about', () => {
    expect(notificationLink({ type: 'order_status', payload: { order_id: id } })).toBe(`/app/orders/${id}`);
    expect(notificationLink({ type: 'contract_update', payload: { contract_id: id } })).toBe(`/app/contracts/${id}`);
    expect(notificationLink({ type: 'job_invite', payload: { posting_id: id } })).toBe(`/jobs/${id}`);
    expect(notificationLink({ type: 'earning_released', payload: { order_id: id } })).toBe('/app/wallet');
    expect(notificationLink({ type: 'kyc_rejected', payload: {} })).toBe('/app/kyc');
    // someone claims the address: prove it in Security settings to keep it
    expect(notificationLink({ type: 'email_claim_filed', payload: {} })).toBe('/app/settings/sessions?add=email_otp');
  });
  it('never builds a link from something that is not an id', () => {
    expect(notificationLink({ type: 'order_status', payload: { order_id: '//evil.example' } })).toBe('/app');
  });
});
