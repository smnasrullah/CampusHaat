import { describe, expect, it } from 'vitest';
import {
  applyDelete, applyEdit, flatten, lastSeq, mergeOutbox, outboxAdd, outboxFail, outboxMessage, outboxRemove, outboxDue, outboxSending, upsertMessage,
  type MessagePages, type OutboxItem,
} from './chatCache';
import type { ChatMessage } from './socket';

const m = (id: string, seq: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, conversation_id: 'c', seq, sender_id: 'u1', from_admin: false, body: id, is_system: false, system_code: null, system_params: {}, attachment_count: 0,
  reply_to: null, client_msg_id: null, created_at: '2026-01-01T00:00:00Z', edited_at: null, deleted: false, ...extra,
});
const ids = (d: MessagePages | undefined) => flatten(d).map((x) => x.id);
const data = (): MessagePages => ({ pages: [{ items: [m('c', 3), m('d', 4)], more: true }, { items: [m('a', 1), m('b', 2)], more: false }], pageParams: [null, 3] });

describe('message cache', () => {
  it('shows oldest first and adds a live message once', () => {
    expect(ids(data())).toEqual(['a', 'b', 'c', 'd']);
    const next = upsertMessage(data(), m('e', 5))!;
    expect(ids(next)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids(upsertMessage(next, m('e', 5)))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids(upsertMessage(next, m('a', 1)))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(upsertMessage(undefined, m('e', 5))).toBeUndefined();
  });

  it('keeps the order by seq when a message arrives late', () => {
    expect(ids(upsertMessage(data(), m('x', 3.5)))).toEqual(['a', 'b', 'c', 'x', 'd']);
  });

  it('replaces an optimistic message by its client id when the real one arrives', () => {
    const optimistic = m('local:abc12345', Number.MAX_SAFE_INTEGER, { client_msg_id: 'abc12345', pending: 'sending' });
    const withLocal = upsertMessage(data(), optimistic)!;
    expect(ids(withLocal).at(-1)).toBe('local:abc12345');
    const real = m('srv', 5, { client_msg_id: 'abc12345' });
    const next = upsertMessage(withLocal, real)!;
    expect(ids(next)).toEqual(['a', 'b', 'c', 'd', 'srv']);
    expect(flatten(next).at(-1)?.pending).toBeUndefined();
    // the socket and the POST answer both bring it: still once
    expect(ids(upsertMessage(next, real))).toEqual(['a', 'b', 'c', 'd', 'srv']);
  });

  it('applies edits only to loaded messages, and deletes as "removed"', () => {
    const edited = applyEdit(data(), m('b', 2, { body: 'new', edited_at: '2026-01-01T00:05:00Z' }))!;
    expect(flatten(edited).find((x) => x.id === 'b')).toMatchObject({ body: 'new', edited_at: '2026-01-01T00:05:00Z' });
    const d = data();
    expect(applyEdit(d, m('zzz', 9))).toBe(d);

    const quoted = upsertMessage(data(), m('r', 5, { reply_to: { id: 'b', sender_id: 'u1', from_admin: false, body: 'b', attachment_count: 0, deleted: false } }))!;
    const gone = flatten(applyDelete(quoted, 'b'));
    expect(gone.find((x) => x.id === 'b')).toMatchObject({ deleted: true, body: '' });
    expect(gone.find((x) => x.id === 'r')?.reply_to).toMatchObject({ deleted: true, body: '' });
  });

  it('knows where to catch up from', () => {
    expect(lastSeq(data())).toBe(4);
    expect(lastSeq(upsertMessage(data(), m('local:x', Number.MAX_SAFE_INTEGER, { pending: 'sending' })))).toBe(4);
    expect(lastSeq(undefined)).toBe(0);
  });
});

describe('outbox', () => {
  const item = (id: string, extra: Partial<OutboxItem> = {}): OutboxItem => ({
    clientMsgId: id, conversationId: 'c', admin: false, body: `hi ${id}`, replyToId: null, replyTo: null, file: null, state: 'sending', retryable: false, error: null,
    createdAt: '2026-01-01T00:00:00Z', ...extra,
  });

  it('moves an item through sending, failed and sent', () => {
    let items = outboxAdd([], item('one11111'));
    items = outboxAdd(items, item('two22222'));
    items = outboxFail(items, 'one11111', 'network', true);
    items = outboxFail(items, 'two22222', 'chat_blocked', false);
    expect(items.map((i) => i.state)).toEqual(['failed', 'failed']);
    // only the failure that may pass is sent again, with the same client id
    expect(outboxDue(items).map((i) => i.clientMsgId)).toEqual(['one11111']);
    items = outboxSending(items, 'one11111');
    expect(items[0]).toMatchObject({ state: 'sending', error: null });
    expect(outboxDue(items)).toEqual([]);
    expect(outboxRemove(items, 'one11111').map((i) => i.clientMsgId)).toEqual(['two22222']);
  });

  it('a queued message is due, oldest first, and looks like one being sent', () => {
    const items = [item('late2222', { state: 'queued', createdAt: '2026-01-01T00:00:09Z' }), item('early111', { state: 'queued' })];
    expect(outboxDue(items).map((i) => i.clientMsgId)).toEqual(['early111', 'late2222']);
    expect(outboxMessage(items[0], 'u1').pending).toBe('sending');
  });

  it('adding the same client id twice keeps one item', () => {
    expect(outboxAdd(outboxAdd([], item('one11111')), item('one11111', { body: 'again' }))).toHaveLength(1);
  });

  it('shows unsent messages last, and drops one the server already delivered', () => {
    const server = [m('a', 1), m('b', 2, { client_msg_id: 'two22222' })];
    const merged = mergeOutbox(server, [item('one11111'), item('two22222'), item('other', { conversationId: 'elsewhere' })], 'c', 'u1');
    expect(merged.map((x) => x.id)).toEqual(['a', 'b', 'local:one11111']);
    expect(merged.at(-1)).toMatchObject({ pending: 'sending', sender_id: 'u1', body: 'hi one11111' });
    expect(mergeOutbox(server, [], 'c', 'u1')).toBe(server);
  });

  it('labels an admin answer as from the admin team', () => {
    expect(outboxMessage(item('adm11111', { admin: true }), 'admin-id')).toMatchObject({ sender_id: null, from_admin: true });
  });
});
