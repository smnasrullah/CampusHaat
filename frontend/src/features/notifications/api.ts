/**
 * Notifications from the server: a newest-first list in pages, the unread count, read / open / delete / clear.
 * Every key starts with 'notif-unread' so one invalidation (a live event, another tab) refreshes the badge and lists.
 * The server decides where a notification leads (`target.route`, from its registry); the browser never builds a link.
 */
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorCode, errorMessage } from '@/lib/api';
import { toast } from '@/lib/toast';
import i18n from '@/i18n';

export interface Notice {
  id: string;
  type: string;
  title_key: string;
  body_key: string | null;
  payload: Record<string, string>;
  target: { kind: string; id: string | null; route: string };
  read: boolean;
  read_at: string | null;
  created_at: string;
}

export const NOTICES = ['notif-unread'] as const;
export const PAGE = 20;
const listKey = (unread: boolean) => [...NOTICES, 'list', { unread }] as const;
type Pages = InfiniteData<Notice[], string | null>;

/** Tell this person's other tabs (polling fallback when the socket is down; the socket tells them too). */
const CHANNEL = 'ch-notifications';
let channel: BroadcastChannel | null = null;
function tabs(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  return (channel ??= new BroadcastChannel(CHANNEL));
}
export function announceChange(): void { tabs()?.postMessage('changed'); }
/** Mounted once (RealtimeProvider): another tab changed something, refresh. Returns the unsubscribe. */
export function listenToOtherTabs(qc: QueryClient): () => void {
  const ch = tabs();
  if (!ch) return () => {};
  const on = () => void qc.invalidateQueries({ queryKey: NOTICES });
  ch.addEventListener('message', on);
  return () => ch.removeEventListener('message', on);
}

export function useNotices(unread: boolean, enabled = true) {
  return useInfiniteQuery({
    queryKey: listKey(unread),
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => (await api.get<Notice[]>('/notifications', { params: { limit: PAGE, unread: unread || undefined, before: pageParam ?? undefined } })).data,
    getNextPageParam: (last) => (last.length < PAGE ? null : `${last.at(-1)!.created_at}|${last.at(-1)!.id}`),
  });
}

/** Change one notification in every cached list (both filters), and the count, at once. */
function patchCache(qc: QueryClient, fn: (n: Notice) => Notice | null, countDelta: number): void {
  for (const unread of [false, true]) {
    qc.setQueryData<Pages>(listKey(unread), (d) => d && { ...d, pages: d.pages.map((p) => p.map(fn).filter((n): n is Notice => n !== null)) });
  }
  if (countDelta) qc.setQueryData<number>(NOTICES, (c) => (typeof c === 'number' ? Math.max(0, c + countDelta) : c));
}
const markedRead = (id: string) => (n: Notice) => (n.id === id ? { ...n, read: true, read_at: n.read_at ?? new Date().toISOString() } : n);

export function useNoticeActions() {
  const qc = useQueryClient();
  const settle = () => { announceChange(); void qc.invalidateQueries({ queryKey: NOTICES }); };
  const read = useMutation({
    mutationFn: (n: Notice) => api.patch(`/notifications/${n.id}/read`),
    onMutate: (n) => patchCache(qc, markedRead(n.id), n.read ? 0 : -1),
    onSettled: settle,
  });
  const remove = useMutation({
    mutationFn: (n: Notice) => api.delete(`/notifications/${n.id}`),
    onMutate: (n) => patchCache(qc, (x) => (x.id === n.id ? null : x), n.read ? 0 : -1),
    onSettled: settle,
  });
  const readAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onMutate: () => { patchCache(qc, (n) => ({ ...n, read: true }), 0); qc.setQueryData<number>(NOTICES, 0); },
    onSettled: settle,
  });
  const clear = useMutation({
    mutationFn: () => api.delete('/notifications'),
    onMutate: () => { patchCache(qc, () => null, 0); qc.setQueryData<number>(NOTICES, 0); },
    onSettled: settle,
  });
  return { read, remove, readAll, clear };
}

/** Where the "no longer available" page lives. */
export const GONE_PATH = '/app/notifications/gone';

/**
 * Click on a notification: it reads as read at once, the server marks it and checks the target is still there and
 * still the reader's, then we go there (the item is highlighted on arrival). Gone or no access: the friendly page.
 */
export function useOpenNotice(onLeave?: () => void) {
  const qc = useQueryClient();
  const go = useNavigate();
  return useCallback(async (n: Notice) => {
    patchCache(qc, markedRead(n.id), n.read ? 0 : -1);
    onLeave?.();
    try {
      const { route } = (await api.post<{ route: string | null }>(`/notifications/${n.id}/open`)).data;
      if (route && route.startsWith('/') && !route.startsWith('//')) go(route, { state: { highlight: n.target.id ?? true } });
      else go(GONE_PATH);
    } catch (e) {
      if (errorCode(e) === 'notification_not_found') go(GONE_PATH); // deleted in another tab
      else toast.error(errorMessage(e, i18n.t));
    } finally {
      announceChange();
      void qc.invalidateQueries({ queryKey: NOTICES });
    }
  }, [qc, go, onLeave]);
}
