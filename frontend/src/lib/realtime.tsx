/** Connects the live socket while signed in and keeps the react-query cache current.
 *  Server state stays in react-query; typing indicators (seconds long) live in this context. */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import i18n from '@/i18n';
import { useAuth } from '@/store/auth';
import { api, refreshSession, type Conversation } from './api';
import { applyDelete, applyEdit, lastSeq, msgsKey, outbox, upsertMessage, type MessagePages } from './chatCache';
import { flushOutbox, stopOutbox } from './chatSend';
import { showDesktop } from './desktopNotify';
import { resyncPush } from './push';
import { createLiveSocket, type ChatMessage, type LiveEvent } from './socket';
import { reportDrop } from './telemetry';
import { wsUrl } from './wsUrl';
import { listenToOtherTabs } from '@/features/notifications/api';
import { toast } from './toast';

const TYPING_SHOWN_MS = 4000;

interface Live {
  connected: boolean;
  /** user ids typing in a conversation right now */
  typingIn: (conversationId: string) => string[];
  sendTyping: (conversationId: string) => void;
  sendDelivered: (conversationId: string, seq: number) => void;
}
const Ctx = createContext<Live>({ connected: false, typingIn: () => [], sendTyping: () => {}, sendDelivered: () => {} });
export const useLive = () => useContext(Ctx);

/** The conversation on screen (the thread is open), so its messages count as read and need no toast. */
let openConversation: { id: string; admin: boolean } | null = null;
export function setOpenConversation(c: { id: string; admin: boolean } | null): void { openConversation = c; }

type Cached = Conversation | Conversation[] | undefined;
const mapConversations = (data: Cached, fn: (c: Conversation) => Conversation): Cached => (Array.isArray(data) ? data.map(fn) : data ? fn(data) : data);
const findConversation = (qc: QueryClient, id: string): Conversation | undefined => {
  for (const [, data] of qc.getQueriesData<Cached>({ queryKey: ['convs'] })) {
    const found = Array.isArray(data) ? data.find((c) => c.id === id) : data?.id === id ? data : undefined;
    if (found) return found;
  }
  return undefined;
};
const isMuted = (c: Conversation | undefined) => !!c?.muted_until && new Date(c.muted_until).getTime() > Date.now();

/** After a reconnect: fetch what arrived while the socket was away (after_seq) for the conversation on screen. */
async function catchUp(qc: QueryClient, open: { id: string; admin: boolean }): Promise<void> {
  const key = msgsKey(open.id, open.admin);
  let after = lastSeq(qc.getQueryData<MessagePages>(key));
  if (open.admin || !after) return void qc.invalidateQueries({ queryKey: key });
  for (let i = 0; i < 5; i++) {
    const rows = (await api.get<ChatMessage[]>(`/conversations/${open.id}/messages`, { params: { after_seq: after, limit: 100 } })).data;
    rows.forEach((m) => qc.setQueryData<MessagePages>(key, (d) => upsertMessage(d, m)));
    if (rows.length < 100) return;
    after = rows.at(-1)!.seq;
  }
  void qc.invalidateQueries({ queryKey: key });
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const userId = useAuth((s) => s.me?.id);
  const hasToken = useAuth((s) => !!s.token);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [connected, setConnected] = useState(false);
  const [typing, setTyping] = useState<Record<string, Record<string, number>>>({});
  const socket = useRef<ReturnType<typeof createLiveSocket> | null>(null);
  const go = useRef(navigate);
  go.current = navigate;

  useEffect(() => {
    if (!userId || !hasToken) return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const refetchChat = () => [['convs'], ['unread'], ['notif-unread'], ['admin', 'support']].forEach((k) => qc.invalidateQueries({ queryKey: k }));
    const setOnline = (ids: Set<string>, online: boolean) =>
      qc.setQueriesData<Cached>({ queryKey: ['convs'] }, (d) => mapConversations(d, (c) => ({ ...c, participants: c.participants.map((p) => (ids.has(p.id) ? { ...p, online } : p)) })));
    const stopTyping = (conv: string, user: string, until: number) =>
      setTyping((t) => {
        if ((t[conv]?.[user] ?? 0) > until) return t; // a newer keystroke arrived
        const rest = { ...t[conv] };
        delete rest[user];
        return { ...t, [conv]: rest };
      });

    /** A message from someone else: tell the sender it arrived, and alert unless the chat is on screen or muted. */
    const incoming = (conv: string, m: ChatMessage) => {
      if (m.is_system || m.sender_id === userId) return;
      const onScreen = openConversation?.id === conv && document.visibilityState === 'visible';
      if (onScreen) return;
      socket.current?.delivered(conv, m.seq);
      const c = findConversation(qc, conv);
      if (isMuted(c)) return;
      const who = c?.participants.find((p) => p.id === m.sender_id)?.name ?? (m.from_admin ? i18n.t('chat.adminName') : c?.title ?? '');
      const open = () => go.current(`/app/messages?c=${conv}`);
      if (document.visibilityState === 'visible') toast.ask(who ? i18n.t('chat.toast', { name: who }) : i18n.t('chat.toastAnon'), i18n.t('chat.open'), open);
      else showDesktop(who || i18n.t('msg.title'), i18n.t('chat.desktopText'), conv, open);
    };

    const onEvent = (e: LiveEvent) => {
      switch (e.type) {
        case 'ready':
          refetchChat();
          setOnline(new Set(e.online), true);
          void flushOutbox(qc);
          if (openConversation) void catchUp(qc, openConversation).catch(() => {});
          qc.invalidateQueries({ queryKey: ['msgs'], refetchType: 'none' }); // other threads reload when opened
          break;
        case 'resync':
          refetchChat();
          qc.invalidateQueries({ queryKey: ['msgs'] });
          break;
        case 'message':
          qc.setQueryData<MessagePages>(msgsKey(e.conversation_id), (d) => upsertMessage(d, e.message));
          if (e.message.sender_id) stopTyping(e.conversation_id, e.message.sender_id, Number.MAX_SAFE_INTEGER);
          qc.invalidateQueries({ queryKey: ['convs'] });
          qc.invalidateQueries({ queryKey: ['unread'] });
          incoming(e.conversation_id, e.message);
          break;
        case 'message_edited':
          qc.setQueryData<MessagePages>(msgsKey(e.conversation_id), (d) => applyEdit(d, e.message));
          qc.invalidateQueries({ queryKey: ['convs'] });
          break;
        case 'message_deleted':
          qc.setQueryData<MessagePages>(msgsKey(e.conversation_id), (d) => applyDelete(d, e.message_id));
          qc.invalidateQueries({ queryKey: ['convs'] });
          qc.invalidateQueries({ queryKey: ['unread'] });
          break;
        case 'message.delivered':
        case 'message.read':
          qc.invalidateQueries({ queryKey: ['convs'] }); // the ticks come with the conversation
          qc.invalidateQueries({ queryKey: ['receipt', e.conversation_id] }); // an open "Seen 14:32"
          break;
        case 'conversation':
          qc.invalidateQueries({ queryKey: ['convs'] });
          qc.invalidateQueries({ queryKey: ['unread'] });
          break;
        case 'support':
          qc.invalidateQueries({ queryKey: ['admin', 'support'] });
          qc.invalidateQueries({ queryKey: msgsKey(e.conversation_id, true) });
          break;
        case 'read':
          qc.invalidateQueries({ queryKey: ['convs'] });
          qc.invalidateQueries({ queryKey: ['unread'] });
          qc.invalidateQueries({ queryKey: ['notif-unread'] });
          break;
        case 'notification':
          qc.invalidateQueries({ queryKey: ['notif-unread'] });
          if (e.kind !== 'message') ['order', 'orders', 'contract', 'contracts', 'posting', 'proposals'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
          break;
        case 'presence':
          setOnline(new Set([e.user_id]), e.online);
          break;
        case 'typing': {
          const until = Date.now() + TYPING_SHOWN_MS;
          setTyping((t) => ({ ...t, [e.conversation_id]: { ...t[e.conversation_id], [e.user_id]: until } }));
          const timer = setTimeout(() => { timers.delete(timer); stopTyping(e.conversation_id, e.user_id, until); }, TYPING_SHOWN_MS);
          timers.add(timer);
          break;
        }
      }
    };

    const stopTabs = listenToOtherTabs(qc); // notifications read / deleted in another tab (also when the socket is down)
    const online = () => { void flushOutbox(qc); socket.current?.wake(); };
    const shown = () => { if (document.visibilityState === 'visible') socket.current?.wake(); };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', shown);
    socket.current = createLiveSocket({
      url: wsUrl(), // VITE_WS_BASE on hosts whose /api rewrite cannot carry a WebSocket (lib/wsUrl.ts)
      // a new single-use ticket for every connection; the request refreshes an expired login by itself
      getTicket: async () => (await api.post<{ ticket: string }>('/ws/ticket')).data.ticket,
      refresh: refreshSession,
      onEvent,
      onStatus: setConnected, // never the connection line: a socket that is down while HTTP works only means polling
      onDrop: reportDrop,
    });
    void resyncPush(userId).catch(() => {});
    return () => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', shown);
      stopTabs();
      socket.current?.close();
      socket.current = null;
      timers.forEach(clearTimeout);
      stopOutbox();
      outbox.clear();
      setConnected(false);
      setTyping({});
    };
  }, [userId, hasToken, qc]);

  const value = useMemo<Live>(() => ({
    connected,
    typingIn: (c) => Object.keys(typing[c] ?? {}),
    sendTyping: (c) => socket.current?.typing(c),
    sendDelivered: (c, seq) => socket.current?.delivered(c, seq),
  }), [connected, typing]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export interface UnreadCounts { messages: number; conversations: number; requests: number }
/** Unread chat messages, conversations and open message requests for the badges. Polls slowly in case the socket is down. */
export function useUnreadCounts(): UnreadCounts {
  const token = useAuth((s) => !!s.token);
  const { connected } = useLive();
  const data = useQuery({ queryKey: ['unread'], enabled: token, refetchInterval: connected ? 120_000 : 30_000, queryFn: async () => (await api.get<UnreadCounts>('/conversations/unread')).data }).data;
  return { messages: data?.messages ?? 0, conversations: data?.conversations ?? 0, requests: data?.requests ?? 0 };
}
export const useUnreadMessages = (): number => useUnreadCounts().messages;
export function useUnreadNotifications(): number {
  const token = useAuth((s) => !!s.token);
  const { connected } = useLive();
  return useQuery({ queryKey: ['notif-unread'], enabled: token, refetchInterval: connected ? 120_000 : 30_000, queryFn: async () => (await api.get<{ count: number }>('/notifications/unread-count')).data.count }).data ?? 0;
}
