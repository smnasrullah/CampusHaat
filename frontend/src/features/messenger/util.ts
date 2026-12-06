/** Small pure helpers of the messenger (tested in util.test.ts). */
import type { Conversation } from '@/lib/api';
import type { ChatMessage } from '@/lib/socket';

/** The server lets people edit their own message this long (EDIT_WINDOW in the API). */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
export const MAX_BODY = 2000;
export const MAX_REPORT_MESSAGES = 20;

export type Tick = 'sending' | 'failed' | 'sent' | 'delivered' | 'seen';

/** sending (clock) · sent (one tick) · delivered (two ticks) · seen (two coloured ticks).
 *  "Seen" is never shown when the other side hides read receipts (others_read_seq is null). */
export function tickState(m: Pick<ChatMessage, 'seq' | 'pending'>, c: Pick<Conversation, 'others_delivered_seq' | 'others_read_seq'>): Tick {
  if (m.pending === 'sending') return 'sending';
  if (m.pending === 'failed') return 'failed';
  if (c.others_read_seq !== null && m.seq <= c.others_read_seq) return 'seen';
  if (m.seq <= c.others_delivered_seq) return 'delivered';
  return 'sent';
}

export const canEditMessage = (m: ChatMessage, mine: boolean, now = Date.now()): boolean =>
  mine && !m.deleted && !m.is_system && !m.pending && now - new Date(m.created_at).getTime() <= EDIT_WINDOW_MS;

export const isMuted = (c: Pick<Conversation, 'muted_until'>, now = Date.now()): boolean => !!c.muted_until && new Date(c.muted_until).getTime() > now;

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }); // 2026-01-31
/** The calendar day (Bangladesh time) a message belongs to: the key of the day separators. */
export const dayKey = (iso: string): string => DAY.format(new Date(iso));

/** The message list with a marker before the first message of each day. */
export type Row = { kind: 'day'; key: string; iso: string } | { kind: 'message'; message: ChatMessage };
export function withDays(messages: ChatMessage[]): Row[] {
  const rows: Row[] = [];
  let day = '';
  for (const message of messages) {
    const k = dayKey(message.created_at);
    if (k !== day) { day = k; rows.push({ kind: 'day', key: k, iso: message.created_at }); }
    rows.push({ kind: 'message', message });
  }
  return rows;
}

/** The other person of a one-to-one chat. */
export const otherOf = (c: Pick<Conversation, 'participants'>, meId: string) => c.participants.find((p) => p.id !== meId);

/** What a Conversation looks like for an admin reading a support chat. */
export function supportConversation(row: { id: string; account_id: string; account_name: string; account_type: Conversation['participants'][number]['account_type']; last_message_at: string | null }): Conversation {
  return {
    id: row.id, kind: 'support', context_id: null, last_message_at: row.last_message_at, title: row.account_name, context_label: null, unread: 0, last_message: null,
    participants: [{ id: row.account_id, name: row.account_name, account_type: row.account_type, online: false, blocked_by_me: false }], can_send: true,
    request_state: 'none', requested_by_me: false, muted_until: null, last_seq: 0, my_read_seq: 0, others_delivered_seq: 0, others_read_seq: null,
  };
}
