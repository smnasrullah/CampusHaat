// @vitest-environment jsdom
/** The Messages icon: recent chats at the icon, send and reply without leaving the page, find a person and start a
 *  chat, "Open full messenger"; the unread count on the icon. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Conversation } from '@/lib/api';
import type { ChatMessage } from '@/lib/socket';
import { useAuth, type Me } from '@/store/auth';
import { setupDom } from '@/test/setup';
import { MessagesButton } from './MessagesButton';

const ME = { id: 'me', full_name: 'Me', account_type: 'user', status: 'active' } as Me;
const conv = (id: string, name: string, extra: Partial<Conversation> = {}): Conversation => ({
  id, kind: 'direct', context_id: null, last_message_at: '2026-12-08T08:00:00Z', title: name, context_label: null, unread: 0, last_message: null,
  participants: [{ id: `p-${id}`, name, account_type: 'shop', online: false, blocked_by_me: false }], can_send: true, request_state: 'none', requested_by_me: false,
  muted_until: null, last_seq: 1, my_read_seq: 1, others_delivered_seq: 0, others_read_seq: 0, ...extra,
});
const msg = (seq: number, body: string, sender = 'p-c1'): ChatMessage => ({
  id: `m${seq}`, conversation_id: 'c1', seq, sender_id: sender, from_admin: false, body, is_system: false, system_code: null, system_params: {},
  attachment_count: 0, reply_to: null, client_msg_id: null, created_at: '2026-12-08T08:00:00Z', edited_at: null, deleted: false,
});

const sent: { path: string; body: unknown }[] = [];
const server = setupServer(
  http.get('*/api/v1/conversations', () => HttpResponse.json([conv('c1', 'Nilkhet Books', { unread: 2, last_message: msg(1, 'Is the book still there?') })])),
  http.get('*/api/v1/conversations/unread', () => HttpResponse.json({ messages: 2, conversations: 1, requests: 1 })),
  http.get('*/api/v1/conversations/c1', () => HttpResponse.json(conv('c1', 'Nilkhet Books'))),
  http.get('*/api/v1/conversations/c9', () => HttpResponse.json(conv('c9', 'Rahim Uddin', { request_state: 'pending', requested_by_me: true }))),
  http.get('*/api/v1/conversations/:id/messages', () => HttpResponse.json([msg(1, 'Is the book still there?')])),
  http.post('*/api/v1/conversations/:id/messages', async ({ request, params }) => {
    const body = (await request.json()) as { body: string; client_msg_id: string };
    sent.push({ path: `/conversations/${params.id}/messages`, body });
    return HttpResponse.json({ ...msg(2, body.body, 'me'), client_msg_id: body.client_msg_id }, { status: 201 });
  }),
  http.post('*/api/v1/conversations/:id/read', () => new HttpResponse(null, { status: 204 })),
  http.get('*/api/v1/people', () => HttpResponse.json([{ id: 'u9', name: 'Rahim Uddin', account_type: 'user', institution: 'Dhaka University' }])),
  http.post('*/api/v1/conversations', async ({ request }) => { sent.push({ path: '/conversations', body: await request.json() }); return HttpResponse.json(conv('c9', 'Rahim Uddin', { request_state: 'pending', requested_by_me: true }), { status: 201 }); }),
  http.all('*/api/v1/*', () => HttpResponse.json([])),
);
setupDom();
const realMM = () => window.matchMedia;
let mm: typeof window.matchMedia;
beforeAll(() => { server.listen({ onUnhandledFrame: 'bypass' }); mm = realMM(); Element.prototype.scrollTo ??= function () {}; });
beforeEach(() => {
  sent.length = 0;
  useAuth.setState({ me: ME, token: 't', ready: true });
  window.matchMedia = ((q: string) => ({ ...mm(q), matches: q.includes('min-width: 640px') })) as typeof window.matchMedia;
});
afterEach(() => { server.resetHandlers(); window.matchMedia = mm; });
afterAll(() => server.close());

function show() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><MessagesButton /></MemoryRouter></QueryClientProvider>);
}
async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Messages (2)' }));
  return screen.findByRole('dialog', { name: 'Messages' });
}

describe('the quick messenger', () => {
  it('lists recent chats with the account type, a preview and the unread count, and links the full messenger', async () => {
    const user = userEvent.setup();
    show();
    const panel = await openPanel(user);
    const row = await within(panel).findByRole('button', { name: /Nilkhet Books/ });
    expect(row.textContent).toContain('Shop');
    expect(row.textContent).toContain('Is the book still there?');
    expect(within(row).getByLabelText('Unread: 2')).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'Open full messenger' }).getAttribute('href')).toBe('/app/messages');
    expect(within(panel).getByRole('link', { name: '1 message request waiting' }).getAttribute('href')).toBe('/app/messages?box=requests');
  });

  it('the phone sheet says "Messages" once (its own title); the new-chat button has words', async () => {
    window.matchMedia = ((q: string) => ({ ...mm(q), matches: false })) as typeof window.matchMedia; // a phone
    const user = userEvent.setup();
    show();
    const panel = await openPanel(user);
    await within(panel).findByRole('button', { name: /Nilkhet Books/ });
    expect(within(panel).getAllByText('Messages')).toHaveLength(1);
    expect(within(panel).getByRole('button', { name: 'New chat' }).textContent).toContain('New chat');
  });

  it('the wide popover, which has no title bar, keeps its heading', async () => {
    const user = userEvent.setup();
    show();
    const panel = await openPanel(user);
    expect(await within(panel).findByRole('heading', { name: 'Messages' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'New chat' }).textContent).toBe(''); // the icon, named by its label
  });

  it('opens a chat and sends a reply without leaving the page (idempotent client_msg_id)', async () => {
    const user = userEvent.setup();
    show();
    const panel = await openPanel(user);
    await user.click(await within(panel).findByRole('button', { name: /Nilkhet Books/ }));
    expect(await within(panel).findByText('Is the book still there?')).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'Open full messenger' }).getAttribute('href')).toBe('/app/messages?c=c1');
    await user.type(within(panel).getByRole('textbox', { name: 'Write a message…' }), 'Yes, it is.{Enter}');
    await waitFor(() => expect(sent.find((s) => s.path === '/conversations/c1/messages')).toBeTruthy());
    const body = sent.find((s) => s.path === '/conversations/c1/messages')!.body as { body: string; client_msg_id: string };
    expect(body.body).toBe('Yes, it is.');
    expect(body.client_msg_id).toMatch(/.{8,}/);
    expect(await within(panel).findByText('Yes, it is.')).toBeTruthy();
    await user.click(within(panel).getByRole('button', { name: 'Back' }));
    expect(await within(panel).findByRole('button', { name: /Nilkhet Books/ })).toBeTruthy();
  });

  it('finds a person by name and starts a chat (a message request) right there', async () => {
    const user = userEvent.setup();
    show();
    const panel = await openPanel(user);
    await user.click(within(panel).getByRole('button', { name: 'New chat' }));
    await user.type(await within(panel).findByRole('textbox', { name: /Name/ }), 'Rahim');
    await user.click(await within(panel).findByRole('button', { name: /Rahim Uddin/ }, { timeout: 3000 }));
    await waitFor(() => expect(sent).toContainEqual({ path: '/conversations', body: { other_user_id: 'u9' } }));
    expect(await within(panel).findByRole('heading', { name: 'Rahim Uddin' })).toBeTruthy();
  });
});
