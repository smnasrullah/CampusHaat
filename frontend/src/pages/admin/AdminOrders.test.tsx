// @vitest-environment jsdom
/** Admin orders: completing a disputed order asks why first, and sends the reason. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminOrders } from './AdminPages';

const server = setupServer();
const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const OID = '11111111-2222-3333-4444-555555555555';
const ORDER = {
  id: OID, order_no: 'CH-2412-0042', buyer_id: 'b1', seller_id: 's1', shop_id: null, courier_id: 'c1', status: 'disputed', fulfillment: 'delivery',
  item_payment_method: 'cod', items_total: '450.00', delivery_fee: '40.00', commission_percent: '5', released_at: null, pickup_area_id: null, drop_area_id: null,
  buyer_note: null, selected_offer_id: null, created_at: '2026-12-08T10:00:00Z', items: [], events: [],
};

setupDom();
beforeAll(async () => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  server.listen({ onUnhandledFrame: 'error' });
  await i18n.changeLanguage('en');
});
beforeEach(() => useAuth.setState({ me: ADMIN, token: 'tok' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('AdminOrders', () => {
  it('asks for a reason before completing a disputed order', async () => {
    let sent: unknown = null;
    server.use(
      http.get('*/api/v1/admin/orders', () => HttpResponse.json([ORDER])),
      http.post(`*/api/v1/admin/orders/${OID}/resolve-dispute`, async ({ request }) => { sent = await request.json(); return HttpResponse.json({ status: 'completed' }); }),
    );
    renderApp(<AdminOrders />);
    const [button] = await screen.findAllByRole('button', { name: 'Reject dispute (complete)' });
    await userEvent.click(button);
    expect(sent).toBeNull();  // nothing is sent before the reason
    expect(await screen.findByText(i18n.t('admin.completeOrderHint'))).toBeTruthy();  // the parties will read it
    expect(i18n.exists('admin.completeOrderHint')).toBe(true);
    await userEvent.type(await screen.findByLabelText('Reason'), 'Photo shows the handover');
    const dialog = screen.getByRole('dialog');
    await userEvent.click(dialog.querySelector('button[type="submit"], form button:last-of-type') as HTMLElement);
    await waitFor(() => expect(sent).toEqual({ reason: 'Photo shows the handover' }));
  });
});
