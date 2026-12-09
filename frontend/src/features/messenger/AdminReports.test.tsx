// @vitest-environment jsdom
/** Admin Inbox -> Reports: the queue of "Report to admin" tickets, filters with counts, assign / resolve / reopen,
 *  and the chat opened beside it with quick replies. (The chat itself is Thread, covered by the messenger e2e.) */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Toaster from '@/components/Toaster';
import { setLanguage } from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminReports } from './AdminReports';

vi.mock('./Thread', () => ({
  Thread: ({ conv, quickReplies }: { conv: { id: string; title: string | null }; quickReplies?: { id: string; label: string }[] }) => (
    <div data-testid="thread">{conv.id}|{conv.title}|{(quickReplies ?? []).map((q) => q.label).join(',')}</div>
  ),
}));

const admin = { id: 'a1', full_name: 'Admin', account_type: 'admin' } as Me;
const row = (o: Record<string, unknown>): Record<string, unknown> => ({
  id: 'r1', conversation_id: 'c1', account_id: 'u1', account_name: 'Mina Rahman', account_type: 'user', category: 'payment', status: 'open', assignee_id: null, assignee_name: null,
  created_at: '2026-12-06T08:00:00Z', updated_at: '2026-12-06T08:00:00Z', resolved_at: null, ...o,
});
let rows = [row({}), row({ id: 'r2', conversation_id: 'c2', account_name: 'Rafi Hasan', account_type: 'shop', category: 'bug', status: 'in_progress', assignee_id: 'a2', assignee_name: 'CampusHaat Admin' })];
const asked: string[] = [];
const patches: Record<string, unknown>[] = [];
const resolvedIds: string[] = [];
let notes: Record<string, unknown>[] = [];
const server = setupServer(
  http.get('*/api/v1/admin/support/reports/counts', () => HttpResponse.json({ open: 1, in_progress: 1, resolved: 4 })),
  http.get('*/api/v1/admin/support/reports', ({ request }) => {
    asked.push(new URL(request.url).search);
    return HttpResponse.json(rows);
  }),
  http.post('*/api/v1/admin/support/reports/resolve', async ({ request }) => {
    const { ids } = (await request.json()) as { ids: string[] };
    resolvedIds.push(...ids);
    rows = rows.map((r) => (ids.includes(r.id as string) ? { ...r, status: 'resolved' } : r));
    return HttpResponse.json({ resolved: ids, already: [], missing: [] });
  }),
  http.get('*/api/v1/admin/support/:conv/notes', () => HttpResponse.json(notes)),
  http.post('*/api/v1/admin/support/:conv/notes', async ({ request }) => {
    const { body } = (await request.json()) as { body: string };
    const note = { id: `n${notes.length + 1}`, author_id: 'a1', author_name: 'Admin', body, created_at: '2026-12-09T09:00:00Z' };
    notes = [...notes, note];
    return HttpResponse.json(note, { status: 201 });
  }),
  http.get('*/api/v1/admin/admins', () => HttpResponse.json([{ id: 'a1', full_name: 'Admin' }, { id: 'a2', full_name: 'CampusHaat Admin' }, { id: 'a3', full_name: 'Nadia Admin' }])),
  http.patch('*/api/v1/admin/support/reports/:id', async ({ params, request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    patches.push({ id: params.id, ...body });
    const next = rows.map((r) => (r.id === params.id ? { ...r, ...body, ...(body.assignee_id === 'a1' ? { assignee_name: 'Admin', status: 'in_progress' } : {}) } : r));
    rows = next;
    return HttpResponse.json(next.find((r) => r.id === params.id));
  }),
);

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  asked.length = 0; patches.length = 0; resolvedIds.length = 0;
  notes = [{ id: 'n1', author_id: 'a2', author_name: 'CampusHaat Admin', body: 'Asked finance to check the TrxID', created_at: '2026-12-08T09:00:00Z' }];
  rows = [row({}), row({ id: 'r2', conversation_id: 'c2', account_name: 'Rafi Hasan', account_type: 'shop', category: 'bug', status: 'in_progress', assignee_id: 'a2', assignee_name: 'CampusHaat Admin' })];
  useAuth.setState({ me: admin, token: 't', ready: true });
});
afterEach(() => { server.resetHandlers(); return setLanguage('en'); });
afterAll(() => server.close());

function Where() { const l = useLocation(); return <output data-testid="where">{l.search}</output>; }
const open = () => renderApp(<><Routes><Route path="*" element={<AdminReports />} /></Routes><Where /><Toaster /></>);

describe('the queue', () => {
  it('lists open reports first: who, what, state and who has it, with no message text', async () => {
    open();
    const list = await screen.findByRole('list', { name: 'Reports' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText('Mina Rahman')).toBeTruthy();
    expect(within(items[0]).getByText('Payment')).toBeTruthy();
    expect(within(items[0]).getByText('Nobody yet')).toBeTruthy();
    expect(within(items[1]).getByText('CampusHaat Admin')).toBeTruthy();
    expect(asked[0]).toBe('?status=open');
  });

  it('shows the counts on the filters and asks the server for each', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole('list', { name: 'Reports' });
    expect(screen.getByRole('button', { name: 'Open (1)' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'In progress (1)' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Resolved (4)' }));
    await waitFor(() => expect(asked).toContain('?status=resolved'));
    await user.click(screen.getByRole('button', { name: 'Mine' }));
    await waitFor(() => expect(asked).toContain('?assignee=me'));
    await user.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(asked).toContain(''));
  });

  it('says so when there is nothing', async () => {
    rows = [];
    open();
    expect(await screen.findByText('No reports here')).toBeTruthy();
  });
});

describe('one report', () => {
  const pick = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click((await screen.findAllByRole('button', { name: new RegExp(name) }))[0]);

  it('opens its chat with quick replies, and the address keeps the choice', async () => {
    const user = userEvent.setup();
    open();
    await pick(user, 'Mina Rahman');
    expect((await screen.findByTestId('thread')).textContent).toBe('c1|Mina Rahman|Received,Need details,Payment check,Fixed,Closing');
    expect(screen.getByTestId('where').textContent).toContain('r=r1');
  });

  it('is taken with "Assign to me", which starts the work', async () => {
    const user = userEvent.setup();
    open();
    await pick(user, 'Mina Rahman');
    await user.click(await screen.findByRole('button', { name: 'Assign to me' }));
    await waitFor(() => expect(patches).toEqual([{ id: 'r1', assignee_id: 'a1' }]));
    expect(await screen.findByText('Report updated')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeTruthy(); // now it is mine: it can be let go
  });

  it('is resolved, then reopened', async () => {
    const user = userEvent.setup();
    open();
    await pick(user, 'Mina Rahman');
    await user.click(await screen.findByRole('button', { name: 'Mark resolved' }));
    await waitFor(() => expect(patches).toEqual([{ id: 'r1', status: 'resolved' }]));
    await user.click(await screen.findByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(patches[1]).toEqual({ id: 'r1', status: 'open' }));
  });

  it('shows what the server refused', async () => {
    server.use(http.patch('*/api/v1/admin/support/reports/:id', () => HttpResponse.json({ detail: { code: 'report_not_found', message: 'x' } }, { status: 404 })));
    const user = userEvent.setup();
    open();
    await pick(user, 'Mina Rahman');
    await user.click(await screen.findByRole('button', { name: 'Mark resolved' }));
    expect((await screen.findByRole('alert')).textContent).toContain('That report does not exist.');
  });
});

describe('in Bangla', () => {
  it('reads the filters and states in Bangla', async () => {
    await setLanguage('bn');
    open();
    expect(await screen.findByRole('button', { name: /খোলা/ })).toBeTruthy();
    expect((await screen.findAllByText('পেমেন্ট')).length).toBeGreaterThan(0);
  });
});

describe('finding and handing out reports', () => {
  it('filters by category and searches account names, and each row shows its age', async () => {
    rows = [row({ created_at: new Date(Date.now() - 5 * 3600_000).toISOString() })];
    const user = userEvent.setup();
    open();
    const list = await screen.findByRole('list', { name: 'Reports' });
    expect(within(list).getByText('5 hours ago')).toBeTruthy();
    await user.click(within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Payment' }));
    await waitFor(() => expect(asked).toContain('?status=open&category=payment'));
    await user.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'mina');
    await waitFor(() => expect(asked).toContain('?status=open&category=payment&q=mina'));
    await user.click(within(screen.getByRole('group', { name: 'Category' })).getByRole('button', { name: 'Any category' }));
    await waitFor(() => expect(asked.at(-1)).toBe('?status=open&q=mina'));
  });

  it('assigns a report to another admin picked by name', async () => {
    const user = userEvent.setup();
    open();
    await user.click((await screen.findAllByRole('button', { name: /Mina Rahman/ }))[0]);
    const picker = await screen.findByRole('combobox', { name: 'Assign to' });
    await waitFor(() => expect(within(picker).getByRole('option', { name: 'Nadia Admin' })).toBeTruthy());
    expect(within(picker).queryByRole('option', { name: 'Admin' })).toBeNull(); // "Assign to me" covers me
    await user.selectOptions(picker, 'a3');
    await waitFor(() => expect(patches).toEqual([{ id: 'r1', assignee_id: 'a3' }]));
  });
});

describe('resolving several at once', () => {
  it('resolves the ticked reports in one request and refreshes the list', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole('list', { name: 'Reports' });
    expect(screen.queryByRole('button', { name: /Resolve selected/ })).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Select Mina Rahman' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Rafi Hasan' }));
    const before = asked.length;
    await user.click(screen.getByRole('button', { name: 'Resolve selected (2)' }));
    await waitFor(() => expect(resolvedIds).toEqual(['r1', 'r2']));
    expect(await screen.findByText('2 resolved')).toBeTruthy();
    await waitFor(() => expect(asked.length).toBeGreaterThan(before));
    expect(screen.queryByRole('button', { name: /Resolve selected/ })).toBeNull();
  });
});

describe('internal notes', () => {
  it('lists the notes on the chat, says only admins see them, and adds one', async () => {
    const user = userEvent.setup();
    open();
    await user.click((await screen.findAllByRole('button', { name: /Mina Rahman/ }))[0]);
    await user.click(await screen.findByText(/Internal notes/));
    const panel = screen.getByRole('group', { name: /Internal notes/ });
    expect(within(panel).getByText('Only admins see these notes.')).toBeTruthy();
    expect(await within(panel).findByText('Asked finance to check the TrxID')).toBeTruthy();
    await user.type(within(panel).getByRole('textbox', { name: 'New note' }), 'Finance confirmed the double charge');
    await user.click(within(panel).getByRole('button', { name: 'Add note' }));
    expect(await within(panel).findByText('Finance confirmed the double charge')).toBeTruthy();
    expect((within(panel).getByRole('textbox', { name: 'New note' }) as HTMLTextAreaElement).value).toBe('');
  });
});

describe('a ticked report that changed meanwhile', () => {
  it('is left out of the bulk resolve once it is resolved', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole('list', { name: 'Reports' });
    await user.click(screen.getByRole('checkbox', { name: 'Select Mina Rahman' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Rafi Hasan' }));
    await user.click(screen.getAllByRole('button', { name: /Rafi Hasan/ })[0]);
    await user.click(await screen.findByRole('button', { name: 'Mark resolved' })); // resolved on its own: the list refetches
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resolve selected (1)' })).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Resolve selected (1)' }));
    await waitFor(() => expect(resolvedIds).toEqual(['r1']));
  });
});
