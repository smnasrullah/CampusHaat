/** Pure helpers for the message cache (react-query infinite data: page 0 is the newest) and the outbox of unsent messages.
 *  The outbox lives in memory only: plaintext of an unsent message must never be written to disk. */
import { useSyncExternalStore } from 'react';
import type { ChatMessage, Quote } from './socket';

export const PAGE_SIZE = 30;
export interface MessagePage { items: ChatMessage[]; more: boolean }
export interface MessagePages { pages: MessagePage[]; pageParams: unknown[] }

/** The cache key of a conversation's messages. Admin support threads have their own (other endpoints). */
export const msgsKey = (conversationId: string, admin = false) => (admin ? ['msgs', 'admin', conversationId] : ['msgs', conversationId]);

const same = (a: ChatMessage, b: ChatMessage) => a.id === b.id || (!!a.client_msg_id && a.client_msg_id === b.client_msg_id);
const bySeq = (a: ChatMessage, b: ChatMessage) => a.seq - b.seq;

/** Add a message that arrived (socket, my own POST answer, catch-up). One already there, by id or by the client id my
 *  optimistic copy carried, is replaced in place; nothing is ever shown twice. */
export function upsertMessage(data: MessagePages | undefined, message: ChatMessage): MessagePages | undefined {
  if (!data?.pages.length) return data;
  let found = false;
  const pages = data.pages.map((p) => {
    if (!p.items.some((m) => same(m, message))) return p;
    found = true;
    return { ...p, items: p.items.map((m) => (same(m, message) ? message : m)).sort(bySeq) };
  });
  if (found) return { ...data, pages };
  const [newest, ...older] = data.pages;
  return { ...data, pages: [{ ...newest, items: [...newest.items, message].sort(bySeq) }, ...older] };
}

/** An edit that arrived live: replaces the message only if it is already loaded. */
export function applyEdit(data: MessagePages | undefined, message: ChatMessage): MessagePages | undefined {
  if (!data?.pages.some((p) => p.items.some((m) => m.id === message.id))) return data;
  return upsertMessage(data, message);
}

/** A deleted message stays as "message removed"; quotes of it lose their text too. */
export function applyDelete(data: MessagePages | undefined, messageId: string): MessagePages | undefined {
  if (!data) return data;
  const gone = (m: ChatMessage): ChatMessage => ({ ...m, deleted: true, body: '', attachment_count: 0 });
  return {
    ...data,
    pages: data.pages.map((p) => ({
      ...p,
      items: p.items.map((m) => {
        if (m.id === messageId) return gone(m);
        if (m.reply_to?.id === messageId) return { ...m, reply_to: { ...m.reply_to, deleted: true, body: '', attachment_count: 0 } };
        return m;
      }),
    })),
  };
}

/** Oldest first, as shown on screen; each message once. */
export function flatten(data: MessagePages | undefined): ChatMessage[] {
  if (!data) return [];
  const seen = new Set<string>();
  const out: ChatMessage[] = [];
  for (const m of [...data.pages].reverse().flatMap((p) => p.items)) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out.sort(bySeq);
}

/** The highest seq the server gave us: where to catch up from after a reconnect. */
export function lastSeq(data: MessagePages | undefined): number {
  return flatten(data).reduce((max, m) => (m.pending ? max : Math.max(max, m.seq)), 0);
}

// ------------------------------------------------------------------ outbox
export interface OutboxItem {
  clientMsgId: string;
  conversationId: string;
  /** an admin answering a support chat */
  admin: boolean;
  body: string;
  replyToId: string | null;
  replyTo: Quote | null;
  file: File | null;
  /** queued: waiting its turn (offline, or behind an older message of the same chat) */
  state: 'queued' | 'sending' | 'failed';
  /** a network or server problem: worth retrying on its own. A refusal (blocked, too long...) is not. */
  retryable: boolean;
  /** the API error code of the last failure */
  error: string | null;
  createdAt: string;
}

const upd = (items: OutboxItem[], id: string, patch: Partial<OutboxItem>) => items.map((i) => (i.clientMsgId === id ? { ...i, ...patch } : i));
export const outboxAdd = (items: OutboxItem[], item: OutboxItem): OutboxItem[] => [...items.filter((i) => i.clientMsgId !== item.clientMsgId), item];
export const outboxRemove = (items: OutboxItem[], id: string): OutboxItem[] => items.filter((i) => i.clientMsgId !== id);
export const outboxSending = (items: OutboxItem[], id: string): OutboxItem[] => upd(items, id, { state: 'sending', error: null });
export const outboxQueue = (items: OutboxItem[], id: string): OutboxItem[] => upd(items, id, { state: 'queued' });
export const outboxFail = (items: OutboxItem[], id: string, error: string, retryable: boolean): OutboxItem[] => upd(items, id, { state: 'failed', error, retryable });
/** What to send when the connection allows: waiting, or failed for a reason that may have passed; oldest first. */
export const outboxDue = (items: OutboxItem[]): OutboxItem[] =>
  items.filter((i) => i.state === 'queued' || (i.state === 'failed' && i.retryable)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

/** A not-yet-sent message as the thread shows it: last in the conversation, with the clock or "Not sent" mark. */
export function outboxMessage(item: OutboxItem, senderId: string | null): ChatMessage {
  return {
    id: `local:${item.clientMsgId}`, conversation_id: item.conversationId, seq: Number.MAX_SAFE_INTEGER, sender_id: item.admin ? null : senderId, from_admin: item.admin,
    body: item.body, is_system: false, system_code: null, system_params: {}, attachment_count: item.file ? 1 : 0, reply_to: item.replyTo,
    client_msg_id: item.clientMsgId, created_at: item.createdAt, edited_at: null, deleted: false, pending: item.state === 'failed' ? 'failed' : 'sending',
  };
}

/** Server messages plus the unsent ones of this conversation. An unsent one the server already knows (by client id: the
 *  socket was faster than my POST answer) is dropped, so the real message replaces it. */
export function mergeOutbox(messages: ChatMessage[], items: OutboxItem[], conversationId: string, senderId: string | null): ChatMessage[] {
  const known = new Set(messages.map((m) => m.client_msg_id).filter(Boolean));
  const mine = items.filter((i) => i.conversationId === conversationId && !known.has(i.clientMsgId)).map((i) => outboxMessage(i, senderId));
  return mine.length ? [...messages, ...mine] : messages;
}

/** Unique, and valid for the server's client_msg_id pattern ^[A-Za-z0-9_-]{8,64}$. */
export const newClientMsgId = (): string => crypto.randomUUID();

let state: OutboxItem[] = [];
const listeners = new Set<() => void>();
const set = (next: OutboxItem[]) => { state = next; listeners.forEach((l) => l()); };
export const outbox = {
  get: () => state,
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  add: (item: OutboxItem) => set(outboxAdd(state, item)),
  remove: (id: string) => set(outboxRemove(state, id)),
  sending: (id: string) => set(outboxSending(state, id)),
  queue: (id: string) => set(outboxQueue(state, id)),
  fail: (id: string, error: string, retryable: boolean) => set(outboxFail(state, id, error, retryable)),
  /** sign-out: plaintext must not outlive the session */
  clear: () => set([]),
};
export const useOutbox = (): OutboxItem[] => useSyncExternalStore(outbox.subscribe, outbox.get);
