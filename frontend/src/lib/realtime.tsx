/** Connects the live socket while signed in and keeps the react-query cache current.
 *  Server state stays in react-query; typing indicators (seconds long) live in this context. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '@/store/auth';
import { api, refreshSession, type Conversation } from './api';
import { appendMessage, type MessagePages } from './chatCache';
import { resyncPush } from './push';
import { createLiveSocket, type LiveEvent } from './socket';

const TYPING_SHOWN_MS = 4000;

interface Live {
  connected: boolean;
  /** user ids typing in a conversation right now */
  typingIn: (conversationId: string) => string[];
  sendTyping: (conversationId: string) => void;
}
const Ctx = createContext<Live>({ connected: false, typingIn: () => [], sendTyping: () => {} });
export const useLive = () => useContext(Ctx);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const userId = useAuth((s) => s.me?.id);
  const hasToken = useAuth((s) => !!s.token);
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [typing, setTyping] = useState<Record<string, Record<string, number>>>({});
  const socket = useRef<ReturnType<typeof createLiveSocket> | null>(null);

  useEffect(() => {
    if (!userId || !hasToken) return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const refetchChat = () => ['convs', 'unread', 'msgs', 'notif-unread'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    const setOnline = (ids: Set<string>, online: boolean) =>
      qc.setQueryData<Conversation[]>(['convs'], (list) => list?.map((c) => ({ ...c, participants: c.participants.map((p) => (ids.has(p.id) ? { ...p, online } : p)) })));
    const stopTyping = (conv: string, user: string, until: number) =>
      setTyping((t) => {
        if ((t[conv]?.[user] ?? 0) > until) return t; // a newer keystroke arrived
        const rest = { ...t[conv] };
        delete rest[user];
        return { ...t, [conv]: rest };
      });

    const onEvent = (e: LiveEvent) => {
      switch (e.type) {
        case 'ready':
          refetchChat();
          setOnline(new Set(e.online), true);
          break;
        case 'resync':
          refetchChat();
          break;
        case 'message':
          qc.setQueryData<MessagePages>(['msgs', e.conversation_id], (d) => appendMessage(d, e.message));
          if (e.message.sender_id) stopTyping(e.conversation_id, e.message.sender_id, Number.MAX_SAFE_INTEGER);
          qc.invalidateQueries({ queryKey: ['convs'] });
          qc.invalidateQueries({ queryKey: ['unread'] });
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

    socket.current = createLiveSocket({
      url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/ws`,
      getToken: () => useAuth.getState().token,
      refresh: refreshSession,
      onEvent,
      onStatus: setConnected,
    });
    void resyncPush(userId).catch(() => {});
    return () => {
      socket.current?.close();
      socket.current = null;
      timers.forEach(clearTimeout);
      setConnected(false);
      setTyping({});
    };
  }, [userId, hasToken, qc]);

  const value = useMemo<Live>(() => ({
    connected,
    typingIn: (c) => Object.keys(typing[c] ?? {}),
    sendTyping: (c) => socket.current?.typing(c),
  }), [connected, typing]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Unread chat messages and notifications for the badges. Polls slowly in case the socket is down. */
export function useUnreadMessages(): number {
  const token = useAuth((s) => !!s.token);
  const { connected } = useLive();
  return useQuery({ queryKey: ['unread'], enabled: token, refetchInterval: connected ? 120_000 : 30_000, queryFn: async () => (await api.get<{ messages: number }>('/conversations/unread')).data }).data?.messages ?? 0;
}
export function useUnreadNotifications(): number {
  const token = useAuth((s) => !!s.token);
  const { connected } = useLive();
  return useQuery({ queryKey: ['notif-unread'], enabled: token, refetchInterval: connected ? 120_000 : 30_000, queryFn: async () => (await api.get<unknown[]>('/notifications', { params: { unread: true } })).data.length }).data ?? 0;
}
