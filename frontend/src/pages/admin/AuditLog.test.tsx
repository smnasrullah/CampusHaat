// @vitest-environment jsdom
/** The audit log exports exactly what its filters show. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminAudit } from './AuditLog';

const server = setupServer();
const exports: URLSearchParams[] = [];
const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  useAuth.setState({ me: ADMIN, token: 'tok' });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  server.use(
    http.get('*/api/v1/admin/audit-logs', () => HttpResponse.json([{ id: '1', actor_id: 'a1', action: 'admin.user_block', target: 'user:u1', ip: '127.0.0.1', at: '2026-12-09T10:00:00Z' }])),
    http.get('*/api/v1/admin/audit-logs.csv', ({ request }) => {
      exports.push(new URL(request.url).searchParams);
      return new HttpResponse('at,actor_id\r\n', { headers: { 'Content-Type': 'text/csv' } });
    }),
  );
});
afterEach(() => { server.resetHandlers(); exports.length = 0; });
afterAll(() => server.close());

describe('AdminAudit export', () => {
  it('downloads the applied filters, not the page', async () => {
    const user = userEvent.setup();
    renderApp(<AdminAudit />);
    await user.type(screen.getByLabelText('Action'), 'admin.user_block');
    await user.click(screen.getByRole('button', { name: 'Filter' }));
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(exports).toHaveLength(1));
    expect(Object.fromEntries(exports[0])).toEqual({ action: 'admin.user_block' });
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it('shows why an export failed', async () => {
    server.use(http.get('*/api/v1/admin/audit-logs.csv', () => HttpResponse.json({ detail: { code: 'rate_limited', message: '' } }, { status: 429 })));
    const user = userEvent.setup();
    renderApp(<AdminAudit />);
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Too many requests. Slow down.')).toBeTruthy();
  });
});
