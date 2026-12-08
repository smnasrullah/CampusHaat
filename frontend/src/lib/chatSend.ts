/** Sending a chat message: optimistic (the outbox shows it at once), idempotent (the same client_msg_id on every retry),
 *  in order per chat, held while offline and sent by itself when the connection is back. The outbox is memory only. */
import type { QueryClient } from '@tanstack/react-query';
import type { AxiosError } from 'axios';
import { api, errorCode } from './api';
import { msgsKey, newClientMsgId, outbox, outboxDue, upsertMessage, type MessagePages, type OutboxItem } from './chatCache';
import { backoff, type ChatMessage, type Quote } from './socket';

const base = (i: OutboxItem) => (i.admin ? `/admin/support/${i.conversationId}` : `/conversations/${i.conversationId}`);

export function newOutboxItem(o: { conversationId: string; admin?: boolean; body: string; replyTo?: Quote | null; file?: File | null }): OutboxItem {
  return {
    clientMsgId: newClientMsgId(), conversationId: o.conversationId, admin: !!o.admin, body: o.body, replyToId: o.replyTo?.id ?? null, replyTo: o.replyTo ?? null,
    file: o.file ?? null, state: 'queued', retryable: false, error: null, createdAt: new Date().toISOString(),
  };
}

async function post(item: OutboxItem): Promise<ChatMessage> {
  if (item.file) {
    const form = new FormData();
    form.append('file', item.file);
    form.append('body', item.body);
    form.append('client_msg_id', item.clientMsgId);
    if (item.replyToId) form.append('reply_to_id', item.replyToId);
    return (await api.post<ChatMessage>(`${base(item)}/attachments`, form, { timeout: 60_000 })).data;
  }
  return (await api.post<ChatMessage>(`${base(item)}/messages`, { body: item.body, client_msg_id: item.clientMsgId, reply_to_id: item.replyToId })).data;
}

/** One attempt. Success: the real message replaces the unsent one. Failure: it stays, marked "Not sent".
 *  Returns whether the failure may pass (network, server, rate limit). */
async function attempt(qc: QueryClient, item: OutboxItem): Promise<'sent' | 'retry' | 'refused'> {
  outbox.sending(item.clientMsgId);
  try {
    const m = await post(item);
    qc.setQueryData<MessagePages>(msgsKey(item.conversationId, item.admin), (d) => upsertMessage(d, m));
    outbox.remove(item.clientMsgId);
    void qc.invalidateQueries({ queryKey: ['convs'] });
    void qc.invalidateQueries({ queryKey: ['admin', 'support'] });
    return 'sent';
  } catch (e) {
    const status = (e as AxiosError).response?.status;
    const retryable = !status || status >= 500 || status === 429;
    outbox.fail(item.clientMsgId, errorCode(e), retryable);
    return retryable ? 'retry' : 'refused';
  }
}

// One flush at a time: a message is never posted twice at once (the server also dedupes by client_msg_id, for an
// answer that was lost on the way back). Asked again while running, the flush makes one more pass.
let running: Promise<void> | null = null;
let again = false;
let failures = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** held: chats whose older message could not go in this flush. Their later messages wait (order holds), and the failed
 *  one waits for the pause, even when the flush is asked for again meanwhile. */
async function pass(qc: QueryClient, held: Set<string>): Promise<void> {
  for (const item of outboxDue(outbox.get())) {
    if (navigator.onLine === false) return; // the 'online' event flushes again
    if (held.has(item.conversationId)) continue;
    const current = outbox.get().find((i) => i.clientMsgId === item.clientMsgId);
    if (!current || current.state === 'sending') continue; // sent or discarded meanwhile
    const result = await attempt(qc, current);
    if (result === 'retry') held.add(item.conversationId);
  }
}

/** Send what is due, oldest first. A network failure is tried again by itself after a growing pause (1 s … 30 s). */
export function flushOutbox(qc: QueryClient): Promise<void> {
  if (running) { again = true; return running; }
  clearTimeout(timer);
  running = (async () => {
    const held = new Set<string>();
    do { again = false; await pass(qc, held); } while (again);
    if (!held.size) { failures = 0; return; }
    timer = setTimeout(() => { void flushOutbox(qc); }, backoff(failures));
    failures += 1;
  })().finally(() => { running = null; });
  return running;
}

/** A new message: in the outbox at once, sent in its turn. */
export function sendMessage(qc: QueryClient, item: OutboxItem): Promise<void> {
  outbox.add({ ...item, state: 'queued' });
  return flushOutbox(qc);
}

/** "Retry" on a message that was not sent: now, not after the pause. */
export function retryNow(qc: QueryClient, clientMsgId: string): Promise<void> {
  outbox.queue(clientMsgId);
  failures = 0;
  return flushOutbox(qc);
}

/** Signed out: no retry may fire later. */
export function stopOutbox(): void {
  clearTimeout(timer);
  failures = 0;
}
