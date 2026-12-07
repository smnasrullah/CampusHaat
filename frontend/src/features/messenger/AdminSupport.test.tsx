// @vitest-environment jsdom
/** Inbox: two tabs, the chats people started and the reports they sent. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { AdminSupport } from './AdminSupport';

vi.mock('./Thread', () => ({ Thread: () => <div data-testid="thread" /> }));
vi.mock('@/lib/realtime', async (orig) => ({ ...(await orig<typeof import('@/lib/realtime')>()), useLive: () => ({ connected: false }) }));

const server = setupServer(
  http.get('*/api/v1/admin/support/reports/counts', () => HttpResponse.json({ open: 2, in_progress: 0, resolved: 0 })),
  http.get('*/api/v1/admin/support/reports', () => HttpResponse.json([])),
  http.get('*/api/v1/admin/support', () => HttpResponse.json([{ id: 'c1', account_id: 'u1', account_name: 'Mina Rahman', account_type: 'user', last_message_at: '2026-12-06T08:00:00Z', waiting: true }])),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('Inbox', () => {
  it('opens on the chats, with the number of open reports on the other tab', async () => {
    renderApp(<Routes><Route path="*" element={<AdminSupport />} /></Routes>);
    expect(await screen.findByText('Mina Rahman')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Chats' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByRole('tab', { name: /Reports\s*2/ })).toBeTruthy();
  });

  it('switches to the reports', async () => {
    const user = userEvent.setup();
    renderApp(<Routes><Route path="*" element={<AdminSupport />} /></Routes>);
    await user.click(await screen.findByRole('tab', { name: /Reports/ }));
    expect(await screen.findByText('No reports here')).toBeTruthy();
  });
});
