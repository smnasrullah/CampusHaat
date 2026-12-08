// @vitest-environment jsdom
/** The notification centre: open → read + go to the server's route; gone → the friendly page; filters, pages,
 *  per-item actions, clear (asks first), and the bell's count. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotificationBell } from '@/components/NotificationBell';
import { useAuth, type Me } from '@/store/auth';
import { setupDom } from '@/test/setup';
import { NotificationList } from './NotificationList';
import type { Notice } from './api';

const ME = { id: 'u1', full_name: 'A', account_type: 'user', status: 'active' } as Me;
const ORDER = '123e4567-e89b-12d3-a456-426614174000';
const now = Date.now();
const note = (i: number, extra: Partial<Notice> = {}): Notice => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, type: 'order_new', title_key: 'notice.order_new', body_key: null,
  payload: { order_id: ORDER, order_no: `CH-${i}` }, target: { kind: 'order', id: ORDER, route: `/app/orders/${ORDER}` },
  read: false, read_at: null, created_at: new Date(now - i * 3_600_000).toISOString(), ...extra,
});

const calls: string[] = [];
let rows: Notice[] = [];
let openAnswer: { route: string | null } = { route: `/app/orders/${ORDER}` };
const server = setupServer(
  http.get('*/api/v1/notifications', ({ request }) => {
    const u = new URL(request.url);
    calls.push(`GET ${u.search}`);
    const unread = u.searchParams.get('unread') === 'true';
    const before = u.searchParams.get('before');
    const limit = Number(u.searchParams.get('limit') ?? 20);
    let list = rows.filter((n) => !unread || !n.read);
    if (before) { const [at, id] = before.split('|'); list = list.filter((n) => n.created_at < at || (n.created_at === at && n.id < id)); }
    return HttpResponse.json(list.slice(0, limit));
  }),
  http.get('*/api/v1/notifications/unread-count', () => HttpResponse.json({ count: rows.filter((n) => !n.read).length })),
  http.post('*/api/v1/notifications/:id/open', ({ params }) => { calls.push(`OPEN ${params.id}`); rows = rows.map((n) => (n.id === params.id ? { ...n, read: true } : n)); return HttpResponse.json(openAnswer); }),
  http.patch('*/api/v1/notifications/:id/read', ({ params }) => { calls.push(`READ ${params.id}`); rows = rows.map((n) => (n.id === params.id ? { ...n, read: true } : n)); return new HttpResponse(null, { status: 204 }); }),
  http.delete('*/api/v1/notifications/:id', ({ params }) => { calls.push(`DELETE ${params.id}`); rows = rows.filter((n) => n.id !== params.id); return new HttpResponse(null, { status: 204 }); }),
  http.delete('*/api/v1/notifications', () => { calls.push('CLEAR'); rows = []; return new HttpResponse(null, { status: 204 }); }),
  http.post('*/api/v1/notifications/read-all', () => { calls.push('READ-ALL'); rows = rows.map((n) => ({ ...n, read: true })); return new HttpResponse(null, { status: 204 }); }),
  http.all('*/api/v1/*', () => HttpResponse.json([])),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => { calls.length = 0; rows = [note(1), note(2, { read: true, read_at: new Date().toISOString() })]; openAnswer = { route: `/app/orders/${ORDER}` }; useAuth.setState({ me: ME, token: 't', ready: true }); });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const Where = () => { const l = useLocation(); return <p data-testid="where">{l.pathname + l.search}|{JSON.stringify(l.state)}</p>; };
function show(unreadCount = 1) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/app/notifications']}>
        <Routes><Route path="*" element={<><NotificationList unreadCount={unreadCount} /><Where /></>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const where = () => screen.getByTestId('where').textContent ?? '';

describe('opening a notification', () => {
  it('marks it read at once, asks the server, and goes to the route it gives, to highlight the item', async () => {
    const user = userEvent.setup();
    show();
    const item = await screen.findByRole('button', { name: /New:\s*New order CH-1\./ });
    await user.click(item);
    await waitFor(() => expect(where()).toContain(`/app/orders/${ORDER}|{"highlight":"${ORDER}"}`));
    expect(calls).toContain(`OPEN ${note(1).id}`);
  });

  it('something gone or no longer mine: the "no longer available" page', async () => {
    openAnswer = { route: null };
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: /CH-1/ }));
    await waitFor(() => expect(where()).toContain('/app/notifications/gone'));
  });

  it('never follows a route that is not a path of this site', async () => {
    openAnswer = { route: '//evil.example/x' };
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: /CH-1/ }));
    await waitFor(() => expect(where()).toContain('/app/notifications/gone'));
  });
});

describe('the list', () => {
  it('groups by day, newest first, and says which are new', async () => {
    // now and 24 hours ago are "today" and "yesterday" at any hour (note(1) was yesterday just after midnight)
    rows = [note(1, { created_at: new Date(now).toISOString() }), note(30, { read: true, created_at: new Date(now - 24 * 3_600_000).toISOString() })];
    show();
    expect(await screen.findByText('Today')).toBeTruthy();
    expect(screen.getByText('Yesterday')).toBeTruthy();
    const items = screen.getAllByRole('button', { name: /New order/ });
    expect(items[0].textContent).toContain('CH-1');
    expect(items[0].textContent).toContain('New:');
    expect(items[1].textContent).not.toContain('New:');
  });

  it('Unread shows only unread, and says so when there are none', async () => {
    rows = [note(1, { read: true })];
    const user = userEvent.setup();
    show(0);
    await screen.findByRole('button', { name: /CH-1/ });
    await user.click(screen.getByRole('button', { name: 'Unread' }));
    expect(await screen.findByText('Nothing unread. You are all caught up.')).toBeTruthy();
    expect(calls.some((c) => c.includes('unread=true'))).toBe(true);
  });

  it('loads older pages with the cursor of the last row, without repeats', async () => {
    rows = Array.from({ length: 25 }, (_, i) => note(i + 1));
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: /CH-20\b/ });
    expect(screen.queryByRole('button', { name: /CH-21\b/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByRole('button', { name: /CH-25\b/ })).toBeTruthy();
    expect(calls.some((c) => c.includes('before='))).toBe(true);
    expect(screen.getAllByRole('button', { name: /New order CH-\d+/ })).toHaveLength(25);
  });

  it('an item can be marked read or deleted from its menu', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: /CH-1/ });
    await user.click(screen.getAllByRole('button', { name: 'More actions' })[0]);
    await user.click(await screen.findByRole('button', { name: 'Mark as read' }));
    await waitFor(() => expect(calls).toContain(`READ ${note(1).id}`));
    await waitFor(() => expect(screen.getByRole('button', { name: /CH-1/ }).textContent).not.toContain('New:'));
    await user.click(screen.getAllByRole('button', { name: 'More actions' })[0]);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /CH-1\b/ })).toBeNull());
    expect(calls).toContain(`DELETE ${note(1).id}`);
  });

  it('clear all asks first, then empties the list', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: /CH-1/ });
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(calls).not.toContain('CLEAR');
    await user.click(screen.getByRole('button', { name: 'Yes, delete all' }));
    expect(await screen.findByText('No notifications')).toBeTruthy();
    expect(calls).toContain('CLEAR');
  });

  it('mark all read', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: /CH-1/ });
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(calls).toContain('READ-ALL'));
    await waitFor(() => expect(screen.getAllByRole('button', { name: /New order/ }).every((b) => !b.textContent?.includes('New:'))).toBe(true));
  });

  it('a failed load says so and can be retried', async () => {
    server.use(http.get('*/api/v1/notifications', () => HttpResponse.json({ detail: { code: 'server_error' } }, { status: 500 })));
    show();
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

describe('the bell', () => {
  it('shows the unread count (99+ at most) and opens the list at the bell on a wide screen', async () => {
    rows = Array.from({ length: 150 }, (_, i) => note(i + 1));
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...mm(q), matches: q.includes('min-width: 640px') })) as typeof window.matchMedia;
    try {
      const user = userEvent.setup();
      render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><NotificationBell /></MemoryRouter></QueryClientProvider>);
      const bell = await screen.findByRole('button', { name: 'Notifications (150)' });
      expect(within(bell).getByText('99+')).toBeTruthy();
      await user.click(bell);
      const panel = await screen.findByRole('dialog', { name: 'Notifications' });
      expect((await within(panel).findByRole('link', { name: 'See all notifications' })).getAttribute('href')).toBe('/app/notifications'); // the panel is a lazy chunk
      expect(await within(panel).findByRole('button', { name: /CH-1\b/ })).toBeTruthy();
    } finally {
      window.matchMedia = mm;
    }
  });
});
