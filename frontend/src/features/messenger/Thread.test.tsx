// @vitest-environment jsdom
/** An admin answering a support chat can send a photo; it goes to the admin endpoint, not the member one.
 *  (The upload itself is stubbed at `api.post`: MSW cannot read a jsdom File out of FormData.) */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useAuth, type Me } from '@/store/auth';
import { setupDom } from '@/test/setup';
import { Thread } from './Thread';
import { supportConversation } from './util';

const ADMIN = { id: 'a1', full_name: 'Admin', account_type: 'admin', status: 'active' } as Me;
const posted: string[] = [];
const server = setupServer(
  http.get('*/api/v1/admin/support/c1/messages', () => HttpResponse.json([])),
  http.all('*/api/v1/*', () => HttpResponse.json([])),
);
setupDom();
beforeAll(() => { server.listen({ onUnhandledFrame: 'bypass' }); Element.prototype.scrollTo ??= function () {}; });
beforeEach(() => { posted.length = 0; useAuth.setState({ me: ADMIN, token: 't', ready: true }); });
afterEach(() => { server.resetHandlers(); vi.restoreAllMocks(); });
afterAll(() => server.close());

describe('an admin in a support chat', () => {
  it('sends a photo through the admin endpoint', async () => {
    const user = userEvent.setup();
    const conv = supportConversation({ id: 'c1', account_id: 'u1', account_name: 'Mina Rahman', account_type: 'user', last_message_at: '2026-12-09T07:00:00Z' });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Thread conv={conv} admin onBack={() => {}} /></MemoryRouter></QueryClientProvider>);
    const real = api.post.bind(api);
    vi.spyOn(api, 'post').mockImplementation(async (url: string, body?: unknown, cfg?: object) => {
      if (!url.endsWith('/attachments')) return real(url, body, cfg);
      const form = body as FormData;
      posted.push(`${url}:${(form.get('file') as File).name}`);
      return { data: {
        id: 'm1', conversation_id: 'c1', seq: 1, sender_id: 'a1', from_admin: true, body: '', is_system: false, system_code: null, system_params: {},
        attachment_count: 1, reply_to: null, client_msg_id: form.get('client_msg_id'), created_at: '2026-12-09T08:00:00Z', edited_at: null, deleted: false,
      } } as never;
    });
    const input = await screen.findByLabelText('Send a photo');
    await user.upload(input, new File([new Uint8Array([137, 80, 78, 71])], 'where-to-tap.png', { type: 'image/png' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(posted).toEqual(['/admin/support/c1/attachments:where-to-tap.png']));
  });
});
