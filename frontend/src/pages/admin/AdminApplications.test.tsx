// @vitest-environment jsdom
/** Role approvals: filter delivery / shop applications and see how long each has waited. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminApplications } from './AdminPages';

const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const ROWS = [
  { account_id: 'u1', account_type: 'delivery', full_name: 'Rahim Courier', account_status: 'active', approval_status: 'pending', address: 'Road 1', vehicle: 'bicycle', created_at: ago(50) },
  { account_id: 'u2', account_type: 'shop', full_name: 'Karim Owner', account_status: 'pending_kyc', approval_status: 'pending', address: 'Road 2', shop_name: 'Karim Store', created_at: ago(3) },
];
const server = setupServer(http.get('*/api/v1/admin/applications', () => HttpResponse.json(ROWS)));
setupDom();
beforeAll(async () => { server.listen({ onUnhandledFrame: 'error' }); await i18n.changeLanguage('en'); });
beforeEach(() => useAuth.setState({ me: ADMIN, token: 'tok' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('role approvals', () => {
  it('filter by account type and show how long each has waited', async () => {
    const user = userEvent.setup();
    renderApp(<AdminApplications />);
    const row = (name: string) => screen.getAllByText(name)[0].closest('tr, li') as HTMLElement;
    expect(await screen.findAllByText('Rahim Courier')).not.toHaveLength(0);
    expect(within(row('Rahim Courier')).getByText('2 days ago')).toBeTruthy();
    expect(within(row('Karim Owner')).getByText('3 hours ago')).toBeTruthy();
    await user.click(within(screen.getByRole('group', { name: 'Account type' })).getByRole('button', { name: 'Shop' }));
    expect(screen.queryAllByText('Rahim Courier')).toHaveLength(0);
    expect(screen.getAllByText('Karim Owner')).not.toHaveLength(0);
  });
});
