/** Sending a chat message: optimistic (the outbox shows it at once), idempotent (the same client_msg_id on every retry). */
import type { QueryClient } from '@tanstack/react-query';
import type { AxiosError } from 'axios';
import { api, errorCode } from './api';
import { msgsKey, newClientMsgId, outbox, outboxRetryable, upsertMessage, type MessagePages, type OutboxItem } from './chatCache';
import type { ChatMessage, Quote } from './socket';

const base = (i: OutboxItem) => (i.admin ? `/admin/support/${i.conversationId}` : `/conversations/${i.conversationId}`);

export function newOutboxItem(o: { conversationId: string; admin?: boolean; body: string; replyTo?: Quote | null; file?: File | null }): OutboxItem {
  return {
    clientMsgId: newClientMsgId(), conversationId: o.conversationId, admin: !!o.admin, body: o.body, replyToId: o.replyTo?.id ?? null, replyTo: o.replyTo ?? null,
    file: o.file ?? null, state: 'sending', retryable: false, error: null, createdAt: new Date().toISOString(),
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

/** One attempt. Success: the real message replaces the unsent one. Failure: it stays, marked "Not sent". */
export async function deliver(qc: QueryClient, item: OutboxItem): Promise<void> {
  outbox.sending(item.clientMsgId);
  try {
    const m = await post(item);
    qc.setQueryData<MessagePages>(msgsKey(item.conversationId, item.admin), (d) => upsertMessage(d, m));
    outbox.remove(item.clientMsgId);
    void qc.invalidateQueries({ queryKey: ['convs'] });
    void qc.invalidateQueries({ queryKey: ['admin', 'support'] });
  } catch (e) {
    const status = (e as AxiosError).response?.status;
    outbox.fail(item.clientMsgId, errorCode(e), !status || status >= 500 || status === 429);
  }
}

export function sendMessage(qc: QueryClient, item: OutboxItem): Promise<void> {
  outbox.add(item);
  return deliver(qc, item);
}

/** The connection is back: send what could not go, oldest first, one after the other. */
export async function retryOutbox(qc: QueryClient): Promise<void> {
  for (const item of outboxRetryable(outbox.get())) await deliver(qc, item);
}
