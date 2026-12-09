import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { ArrowDown, ArrowLeft, Bell, BellOff, Flag, MoreVertical } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PrivateImage } from '@/components/PrivateImage';
import { Alert, Avatar, Button, ErrorState, Loading, Modal, Popover } from '@/components/ui';
import { api, errorMessage, type Conversation } from '@/lib/api';
import {
  applyDelete, flatten, mergeOutbox, msgsKey, outbox, PAGE_SIZE, upsertMessage, useOutbox, type MessagePage, type MessagePages,
} from '@/lib/chatCache';
import { newOutboxItem, retryNow, sendMessage } from '@/lib/chatSend';
import { useEffectsEnabled } from '@/lib/effects';
import { setOpenConversation, useLive } from '@/lib/realtime';
import type { ChatMessage, Quote } from '@/lib/socket';
import { useAuth } from '@/store/auth';
import { Composer, type ComposerProps } from './Composer';
import { dayLabel, timeFmt } from './fmt';
import { MessageBubble } from './MessageBubble';
import { PeopleDialog } from './PeopleDialog';
import { ReportDialog, type ReportTarget } from './ReportDialog';
import { RequestBanner } from './RequestBanner';
import { canEditMessage, isMuted, MAX_REPORT_MESSAGES, withDays } from './util';

const contextPath: Partial<Record<Conversation['kind'], (id: string) => string>> = {
  listing: (id) => `/listing/${id}`, order: (id) => `/app/orders/${id}`, posting: (id) => `/jobs/${id}`, contract: (id) => `/app/contracts/${id}`,
};
/** the live socket has been away this long before the header says "live updates paused" (the thread polls meanwhile) */
const PAUSED_AFTER_MS = 5000;
function useLater(on: boolean, ms: number): boolean {
  const [later, setLater] = useState(false);
  useEffect(() => {
    if (!on) { setLater(false); return; }
    const t = setTimeout(() => setLater(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && later;
}

const MUTE_OPTIONS =[{ key: 'mute1h', hours: 1 }, { key: 'mute8h', hours: 8 }, { key: 'mute1w', hours: 24 * 7 }, { key: 'muteForever', hours: 24 * 365 }] as const;

function MuteMenu({ conv }: { conv: Conversation }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const muted = isMuted(conv);
  const set = useMutation({
    mutationFn: async (hours: number | null) => api.put(`/conversations/${conv.id}/mute`, { hours }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['convs'] }),
  });
  const item = 'flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm font-medium hover:bg-muted focus-visible:bg-muted';
  return (
    <Popover label={t('chat.muteTitle')} trigger={<button type="button" className="icon-btn" aria-label={t(muted ? 'chat.muted' : 'chat.mute')} title={t(muted ? 'chat.muted' : 'chat.mute')}>{muted ? <BellOff className="h-5 w-5" aria-hidden /> : <Bell className="h-5 w-5" aria-hidden />}</button>}>
      {(close) => (
        <div role="group" aria-label={t('chat.muteTitle')}>
          {MUTE_OPTIONS.map((o) => <button key={o.key} type="button" className={item} onClick={() => { set.mutate(o.hours); close(); }}>{t(`chat.${o.key}`)}</button>)}
          {muted && <button type="button" className={clsx(item, 'text-primary')} onClick={() => { set.mutate(null); close(); }}>{t('chat.unmute')}</button>}
        </div>
      )}
    </Popover>
  );
}

/** One conversation: header, the message log, the request banner and the composer. `admin` reads and answers a support chat
 *  through the admin endpoints (photos too; no edit, delete or receipts). */
/** A courier's three taps in an order chat. Their words come with the courier bundle, so only a courier loads them. */
function useCourierReplies(wanted: boolean): ComposerProps['quickReplies'] {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false);
  useEffect(() => { if (wanted) void import('@/i18n/courier').then(() => setReady(true)); }, [wanted]);
  return wanted && ready ? (['onway', 'arrived', 'lost'] as const).map((k) => ({ id: k, label: t(`courier.quick.${k}`), text: t(`courier.quick.${k}Text`) })) : undefined;
}

/** A shop's two taps in an order chat; their words come with the shop bundle. */
function useShopReplies(wanted: boolean): ComposerProps['quickReplies'] {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false);
  useEffect(() => { if (wanted) void import('@/i18n/shop').then(() => setReady(true)); }, [wanted]);
  return wanted && ready ? (['ready', 'alt'] as const).map((k) => ({ id: k, label: t(`shop.quick.${k}`), text: t(`shop.quick.${k}Text`) })) : undefined;
}

/** `compact`: inside the quick messenger (a narrow panel): the back button is always there. */
export function Thread({ conv, admin = false, onBack, quickReplies, compact = false }: { conv: Conversation; admin?: boolean; onBack: () => void; quickReplies?: ComposerProps['quickReplies']; compact?: boolean }) {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me)!;
  const courierReplies = useCourierReplies(me.account_type === 'delivery' && conv.kind === 'order');
  const shopReplies = useShopReplies(me.account_type === 'shop' && conv.kind === 'order');
  const qc = useQueryClient();
  const { connected, typingIn, sendTyping } = useLive();
  const paused = useLater(!connected, PAUSED_AFTER_MS); // a socket still connecting is not worth a dot
  const animate = useEffectsEnabled();
  const key = msgsKey(conv.id, admin);
  const base = admin ? `/admin/support/${conv.id}` : `/conversations/${conv.id}`;

  const [problem, setProblem] = useState('');
  const [people, setPeople] = useState(false);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [zoom, setZoom] = useState<string | null>(null);
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [removing, setRemoving] = useState<ChatMessage | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [below, setBelow] = useState(false);
  const [ready, setReady] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const anchor = useRef(0);
  const firstScroll = useRef(false);

  // ------------------------------------------------------------------ data
  const history = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam }): Promise<MessagePage> => {
      const items = (await api.get<ChatMessage[]>(`${base}/messages`, { params: { before_seq: pageParam ?? undefined, limit: PAGE_SIZE } })).data;
      return { items, more: items.length === PAGE_SIZE };
    },
    getNextPageParam: (last) => (last.more ? last.items[0]?.seq : undefined),
    refetchOnMount: 'always',
    refetchInterval: connected ? false : 5_000, // live socket down: poll (only while the tab is visible)
  });
  const unsent = useOutbox();
  const server = useMemo(() => flatten(history.data as MessagePages | undefined), [history.data]);
  const messages = useMemo(() => mergeOutbox(server, unsent, conv.id, admin ? null : me.id), [server, unsent, conv.id, admin, me.id]);
  const rows = useMemo(() => withDays(messages), [messages]);
  const errors = useMemo(() => new Map(unsent.map((i) => [i.clientMsgId, i.error])), [unsent]);
  const serverSeq = server.at(-1)?.seq ?? 0;

  const names = useMemo(() => new Map(conv.participants.map((p) => [p.id, p.name])), [conv.participants]);
  const isMine = useCallback((m: ChatMessage) => (admin ? m.from_admin : !m.from_admin && m.sender_id === me.id), [admin, me.id]);
  const nameOf = useCallback((id: string | null, fromAdmin: boolean) => (fromAdmin ? t('chat.adminName') : id === me.id ? t('chat.you') : names.get(id ?? '') ?? '—'), [names, me.id, t]);

  useEffect(() => { setOpenConversation({ id: conv.id, admin }); return () => setOpenConversation(null); }, [conv.id, admin]);

  // ------------------------------------------------------------------ scrolling
  const scrollDown = useCallback((smooth: boolean) => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: smooth && animate ? 'smooth' : 'auto' }), [animate]);
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (stick.current) setBelow(false);
  };
  const tail = messages.at(-1);
  const tailMine = !!tail && (!!tail.pending || isMine(tail));
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tail) return;
    if (!firstScroll.current) { el.scrollTop = el.scrollHeight; firstScroll.current = true; setReady(true); return; }
    if (stick.current || tailMine) scrollDown(true);
    else setBelow(true);
  }, [tail?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // pictures load after the first paint: stay at the bottom while the reader is there
  useEffect(() => {
    const el = content.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // older messages: load when the top comes into view, and keep the reading position
  const oldest = messages[0]?.id;
  const loadOlder = useCallback(() => {
    if (!history.hasNextPage || history.isFetchingNextPage) return;
    const el = box.current;
    anchor.current = el ? el.scrollHeight - el.scrollTop : 0;
    void history.fetchNextPage();
  }, [history]);
  const loadRef = useRef(loadOlder);
  loadRef.current = loadOlder;
  useLayoutEffect(() => {
    const el = box.current;
    if (el && anchor.current) { el.scrollTop = el.scrollHeight - anchor.current; anchor.current = 0; }
  }, [oldest]);
  useEffect(() => {
    const el = top.current;
    if (!ready || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries[0]?.isIntersecting) loadRef.current(); }, { root: box.current, rootMargin: '160px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ready, oldest, history.hasNextPage]);

  // ------------------------------------------------------------------ reading
  const marking = useRef(0);
  useEffect(() => {
    if (admin) return;
    const mark = () => {
      if (document.visibilityState !== 'visible' || conv.unread <= 0 || marking.current === serverSeq) return;
      marking.current = serverSeq;
      void api.post(`/conversations/${conv.id}/read`, serverSeq ? { seq: serverSeq } : {})
        .then(() => { void qc.invalidateQueries({ queryKey: ['convs'] }); void qc.invalidateQueries({ queryKey: ['unread'] }); })
        .catch(() => { marking.current = 0; });
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [admin, conv.id, conv.unread, serverSeq, qc]);

  // ------------------------------------------------------------------ actions
  const quoteOf = (m: ChatMessage): Quote => ({ id: m.id, sender_id: m.sender_id, from_admin: m.from_admin, body: m.body.slice(0, 200), attachment_count: m.attachment_count, deleted: m.deleted });
  const send = (text: string, file: File | null) => {
    setProblem('');
    void sendMessage(qc, newOutboxItem({ conversationId: conv.id, admin, body: text, replyTo: reply ? quoteOf(reply) : null, file }));
    setReply(null);
  };
  const edit = useMutation({
    mutationFn: async ({ m, body }: { m: ChatMessage; body: string }) => (await api.patch<ChatMessage>(`/conversations/${conv.id}/messages/${m.id}`, { body })).data,
    onSuccess: (m) => { qc.setQueryData<MessagePages>(key, (d) => upsertMessage(d, m)); setEditing(null); setProblem(''); void qc.invalidateQueries({ queryKey: ['convs'] }); },
    onError: (e) => setProblem(errorMessage(e, t)),
  });
  const remove = useMutation({
    mutationFn: async (m: ChatMessage) => api.delete(`/conversations/${conv.id}/messages/${m.id}`),
    onSuccess: (_, m) => { qc.setQueryData<MessagePages>(key, (d) => applyDelete(d, m.id)); setRemoving(null); void qc.invalidateQueries({ queryKey: ['convs'] }); },
    onError: (e) => { setRemoving(null); setProblem(errorMessage(e, t)); },
  });
  const lastEditable = () => [...messages].reverse().find((m) => canEditMessage(m, isMine(m)));
  const startEdit = (m: ChatMessage) => { setReply(null); setEditing(m); };
  const jump = (id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: animate ? 'smooth' : 'auto' });
    setHighlight(id);
    setTimeout(() => setHighlight((h) => (h === id ? null : h)), 1600);
  };
  const retry = (m: ChatMessage) => { if (m.client_msg_id) void retryNow(qc, m.client_msg_id); };
  const discard = (m: ChatMessage) => { if (m.client_msg_id) outbox.remove(m.client_msg_id); };
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_REPORT_MESSAGES ? (setProblem(t('chat.maxSelected', { n: MAX_REPORT_MESSAGES })), p) : [...p, id]));
  const stopSelecting = () => { setSelecting(false); setPicked([]); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || (e.target as HTMLElement).closest('dialog')) return;
    if (selecting) stopSelecting(); else if (editing) setEditing(null); else if (reply) setReply(null);
  };

  const attachmentPath = (m: ChatMessage, i: number, thumb: boolean) => `${base}/messages/${m.id}/attachments/${i}${thumb ? '?thumb=true' : ''}`;
  const typers = admin ? [] : typingIn(conv.id).map((id) => names.get(id)).filter(Boolean);
  const link = conv.context_id ? contextPath[conv.kind]?.(conv.context_id) : undefined;
  const multi = conv.participants.length > 2;
  const online = conv.kind !== 'support' && conv.participants.some((p) => p.online);
  // one person, offline, who shares "last seen" (the server leaves it out otherwise)
  const seenAt = !online && conv.participants.length === 1 && conv.kind !== 'support' ? conv.participants[0].last_seen_at : null;
  const status = typers.length ? t('chat.typing', { name: typers.join(', ') }) : online ? t('chat.online') : seenAt ? t('chat.lastSeen', { time: `${dayLabel(seenAt, t)} ${timeFmt(seenAt)}` }) : conv.kind === 'support' ? t('chat.supportSub') : '';
  const title = conv.kind === 'support' && !admin ? t('chat.adminName') : conv.title ?? '—';
  const awaitingMyAnswer = conv.request_state === 'pending' && !conv.requested_by_me;

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div className="flex items-center gap-1 border-b border-border px-2 py-2">
        <button type="button" className={clsx('icon-btn', !compact && 'md:hidden')} onClick={onBack} aria-label={t('common.back')}><ArrowLeft className="h-5 w-5" aria-hidden /></button>
        <Avatar name={title} src={conv.participants.length === 1 ? conv.participants[0].avatar_url : null} size={40} className="ml-1" />
        <div className="min-w-0 flex-1 px-2">
          <h2 className="flex items-center gap-1.5 font-semibold">
            <span className="truncate">{title}</span>
            {paused && (
              <span data-live-paused className="inline-flex shrink-0 items-center" title={t('chat.livePaused')}>
                <span className="h-2 w-2 rounded-full bg-muted-fg/60" aria-hidden />
                <span className="sr-only">{t('chat.livePaused')}</span>
              </span>
            )}
          </h2>
          <p className="truncate text-xs text-muted-fg" aria-live="polite">
            {status}
            {conv.context_label && <>{status ? ' · ' : ''}{link ? <Link to={link} className="text-primary underline-offset-2 hover:underline">{conv.context_label}</Link> : conv.context_label}</>}
          </p>
        </div>
        {!admin && (
          <>
            <MuteMenu conv={conv} />
            <button type="button" className={clsx('icon-btn', selecting && 'bg-muted text-primary')} aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))} aria-label={t('chat.selectToReport')} title={t('chat.selectToReport')}><Flag className="h-5 w-5" aria-hidden /></button>
            {conv.kind !== 'support' && <button type="button" className="icon-btn" onClick={() => setPeople(true)} aria-label={t('chat.people')} title={t('chat.people')}><MoreVertical className="h-5 w-5" aria-hidden /></button>}
          </>
        )}
      </div>

      {!admin && <RequestBanner conv={conv} />}

      {selecting && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/60 px-3 py-2 text-sm">
          <span className="flex-1" aria-live="polite">{picked.length ? t('chat.selectedCount', { n: picked.length }) : t('chat.selectHint')}</span>
          <Button size="sm" variant="danger" disabled={!picked.length} onClick={() => setReport({ type: 'messages', ids: picked })}>{t('chat.reportSelected')}</Button>
          <Button size="sm" variant="ghost" onClick={stopSelecting}>{t('common.cancel')}</Button>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        <div ref={box} onScroll={onScroll} className="h-full overflow-y-auto p-3 sm:p-4" role="log" aria-live="polite" aria-relevant="additions" aria-label={t('msg.title')} tabIndex={0}>
          <div ref={content} className="space-y-1">
            <div ref={top} aria-hidden className="h-px" />
            {history.hasNextPage && <div className="text-center"><Button size="sm" variant="ghost" loading={history.isFetchingNextPage} onClick={loadOlder}>{t('chat.older')}</Button></div>}
            {history.isLoading && <Loading rows={3} className="h-12" />}
            {history.isError && <ErrorState compact error={history.error} onRetry={() => void history.refetch()} />}
            {history.isSuccess && !messages.length && <p className="py-8 text-center text-sm text-muted-fg">{t('chat.start')}</p>}
            {rows.map((r) => r.kind === 'day' ? (
              <p key={`day-${r.key}`} className="sticky top-0 z-[1] py-2 text-center"><span className="rounded-full bg-muted px-3 py-0.5 text-xs font-medium text-muted-fg">{dayLabel(r.iso, t)}</span></p>
            ) : (
              <MessageBubble
                  key={r.message.id}
                  m={r.message}
                  mine={isMine(r.message)}
                  conv={conv}
                  senderName={multi && !isMine(r.message) ? nameOf(r.message.sender_id, r.message.from_admin) : undefined}
                  nameOf={nameOf}
                  canEdit={!admin && canEditMessage(r.message, isMine(r.message))}
                  canDelete={!admin && isMine(r.message)}
                  canReply={conv.can_send}
                  selecting={selecting}
                  selected={picked.includes(r.message.id)}
                  highlighted={highlight === r.message.id}
                  error={r.message.client_msg_id ? errors.get(r.message.client_msg_id) : null}
                  attachmentPath={attachmentPath}
                  onSelect={toggle}
                  onReply={(m) => { setEditing(null); setReply(m); }}
                  onEdit={startEdit}
                  onDelete={setRemoving}
                  onRetry={retry}
                  onDiscard={discard}
                  onJump={jump}
                  onZoom={setZoom}
                />
            ))}
          </div>
        </div>
        {below && (
          <button type="button" onClick={() => { scrollDown(true); setBelow(false); }} className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-fg shadow-e2">
            <ArrowDown className="h-4 w-4" aria-hidden />{t('chat.newMessages')}
          </button>
        )}
      </div>

      {problem && <div className="px-3 pb-2"><Alert tone="danger">{problem}</Alert></div>}
      {conv.can_send ? (
        <Composer
          inputRef={input}
          canAttach
          replyTo={reply}
          replyName={reply ? nameOf(reply.sender_id, reply.from_admin) : ''}
          editing={editing}
          onSend={send}
          onSaveEdit={(body) => editing && edit.mutate({ m: editing, body })}
          onCancelReply={() => setReply(null)}
          onCancelEdit={() => setEditing(null)}
          onTyping={() => { if (!admin) sendTyping(conv.id); }}
          onEditLast={() => { const m = lastEditable(); if (m) startEdit(m); }}
          onProblem={setProblem}
          quickReplies={quickReplies ?? courierReplies ?? shopReplies}
        />
      ) : !awaitingMyAnswer && <p className="border-t border-border p-4 text-center text-sm text-muted-fg">{t('chat.readOnly')}</p>}

      <PeopleDialog conv={conv} open={people} onClose={() => setPeople(false)} onReport={(id) => { setPeople(false); setReport({ type: 'user', id }); }} />
      <ReportDialog target={report} onClose={() => setReport(null)} onSent={stopSelecting} />
      <Modal open={!!removing} onClose={() => setRemoving(null)} title={t('chat.deleteTitle')}>
        <div className="space-y-4">
          <p className="text-sm text-muted-fg">{t('chat.deleteBody')}</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => removing && remove.mutate(removing)}>{t('chat.delete')}</Button>
          </div>
        </div>
      </Modal>
      <Modal open={!!zoom} onClose={() => setZoom(null)} title={t('chat.photo')}>{zoom && <PrivateImage path={zoom} alt={t('chat.photo')} className="mx-auto max-h-[70vh] rounded-lg" />}</Modal>
    </div>
  );
}
