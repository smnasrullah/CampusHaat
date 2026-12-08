// @vitest-environment jsdom
/** Message status: clock → ✓ → ✓✓ → seen, and tapping the ticks says when ("Seen 14:32"). */
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setupDom } from '@/test/setup';
import type { ChatMessage } from '@/lib/socket';
import { MessageBubble, type BubbleProps } from './MessageBubble';
import { tickState } from './util';

const M: ChatMessage = {
  id: 'm1', conversation_id: 'c1', seq: 5, sender_id: 'me', from_admin: false, body: 'hello', is_system: false, system_code: null, system_params: {},
  attachment_count: 0, reply_to: null, client_msg_id: 'x', created_at: '2026-12-08T08:30:00Z', edited_at: null, deleted: false,
};
const noop = () => {};
const props = (over: Partial<BubbleProps> = {}): BubbleProps => ({
  m: M, mine: true, conv: { others_delivered_seq: 5, others_read_seq: 5 }, nameOf: () => 'Me', canEdit: false, canDelete: false, canReply: false,
  selecting: false, selected: false, highlighted: false, attachmentPath: () => '', onSelect: noop, onReply: noop, onEdit: noop, onDelete: noop,
  onRetry: noop, onDiscard: noop, onJump: noop, onZoom: noop, ...over,
} as BubbleProps);

const server = setupServer(
  http.get('*/api/v1/conversations/c1/messages/m1/receipt', () => HttpResponse.json({ delivered_at: '2026-12-08T08:31:00Z', read_at: '2026-12-08T08:32:00Z' })),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('ticks', () => {
  it('go sending → sent → delivered → seen, and failed', () => {
    const c = (d: number, r: number | null) => ({ others_delivered_seq: d, others_read_seq: r });
    expect(tickState({ seq: 5, pending: 'sending' }, c(9, 9))).toBe('sending');
    expect(tickState({ seq: 5, pending: 'failed' }, c(9, 9))).toBe('failed');
    expect(tickState({ seq: 5 }, c(4, 4))).toBe('sent');
    expect(tickState({ seq: 5 }, c(5, 4))).toBe('delivered');
    expect(tickState({ seq: 5 }, c(5, 5))).toBe('seen');
    expect(tickState({ seq: 5 }, c(5, null))).toBe('delivered'); // receipts hidden: never "seen"
  });

  it('tapping a sent message says when it was delivered and seen (Bangladesh time)', async () => {
    const user = userEvent.setup();
    render(<QueryClientProvider client={new QueryClient()}><MessageBubble {...props()} /></QueryClientProvider>);
    await user.click(screen.getByRole('button', { name: /Message info/ }));
    const info = await screen.findByRole('dialog', { name: 'Message info' });
    expect(await within(info).findByText(/Seen 14:32/)).toBeTruthy();
    expect(within(info).getByText(/Delivered 14:31/)).toBeTruthy();
  });

  it('a message still sending has nothing to tap', () => {
    render(<QueryClientProvider client={new QueryClient()}><MessageBubble {...props({ m: { ...M, pending: 'sending' } })} /></QueryClientProvider>);
    expect(screen.queryByRole('button', { name: /Message info/ })).toBeNull();
    expect(screen.getByText('Sending')).toBeTruthy();
  });
});
