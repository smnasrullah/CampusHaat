import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { ArrowLeft, Flag, ImagePlus, MoreVertical, Send } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { PrivateImage } from '@/components/PrivateImage';
import { Alert, Badge, Button, EmptyState, ErrorState, Field, Input, LinkButton, Loading, Modal, Select, Textarea } from '@/components/ui';
import { dateFmt, num } from '@/i18n';
import { api, errorMessage, type Conversation } from '@/lib/api';
import { appendMessage, flatten, PAGE_SIZE, type MessagePage, type MessagePages } from '@/lib/chatCache';
import { PHOTO_TYPES, MAX_PHOTO_BYTES } from '@/lib/photos';
import { useLive } from '@/lib/realtime';
import type { ChatMessage } from '@/lib/socket';
import { useAuth } from '@/store/auth';

const REPORT_REASONS = ['spam', 'abuse', 'scam', 'other'] as const;
type ReportTarget = { target_type: 'message' | 'user'; target_id: string };

const contextPath: Partial<Record<Conversation['kind'], (id: string) => string>> = {
  listing: (id) => `/listing/${id}`, order: (id) => `/app/orders/${id}`, posting: (id) => `/jobs/${id}`, contract: (id) => `/app/contracts/${id}`,
};

/** System messages are translated from their code; the stored English text is the fallback. */
function useSystemText() {
  const { t } = useTranslation();
  return (m: ChatMessage) => (m.system_code ? t(`chat.system.${m.system_code}`, { ...m.system_params, defaultValue: m.body }) : m.body);
}

function Dot({ on }: { on: boolean }) {
  const { t } = useTranslation();
  return <span role="img" aria-label={t(on ? 'chat.online' : 'chat.offline')} className={clsx('inline-block h-2.5 w-2.5 shrink-0 rounded-full', on ? 'bg-success' : 'bg-border')} />;
}

function ConversationList({ items, loading, active, onOpen }: { items: Conversation[]; loading: boolean; active: string | null; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const systemText = useSystemText();
  if (loading) return <div className="p-3"><Loading rows={3} /></div>;
  if (!items.length) return <div className="p-3"><EmptyState title={t('msg.empty')} hint={t('msg.emptyHint')} action={<LinkButton to="/browse" size="sm">{t('nav.browse')}</LinkButton>} /></div>;
  return (
    <ul>
      {items.map((c) => (
        <li key={c.id}>
          <button type="button" onClick={() => onOpen(c.id)} aria-current={active === c.id} className={clsx('flex w-full flex-col gap-1 border-b border-border px-4 py-3 text-left transition hover:bg-muted', active === c.id && 'bg-primary/10')}>
            <span className="flex items-center gap-2">
              <Dot on={c.participants.some((p) => p.online)} />
              <span className="min-w-0 flex-1 truncate font-medium">{c.title ?? '—'}</span>
              {c.unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-fg" aria-label={t('chat.unread', { n: num(c.unread) })}>{num(c.unread)}</span>}
            </span>
            <span className="truncate text-xs text-muted-fg">{t(`chat.kind.${c.kind}`)}{c.context_label ? ` · ${c.context_label}` : ''}</span>
            {c.last_message && <span className="truncate text-xs text-muted-fg">{c.last_message.is_system ? systemText(c.last_message) : c.last_message.body || t('chat.photo')}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function ReportModal({ target, onClose }: { target: ReportTarget | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<string>('abuse');
  const [details, setDetails] = useState('');
  const send = useMutation({ mutationFn: async () => api.post('/reports', { ...target, reason, details: details || null }) });
  const close = () => { send.reset(); setDetails(''); onClose(); };
  return (
    <Modal open={!!target} onClose={close} title={t(target?.target_type === 'user' ? 'chat.reportUser' : 'chat.reportMessage')}>
      {send.isSuccess ? <Alert tone="success" action={<Button size="sm" onClick={close}>{t('common.close')}</Button>}>{t('chat.reported')}</Alert> : (
        <div className="space-y-4">
          {send.isError && <Alert tone="danger">{errorMessage(send.error, t)}</Alert>}
          <Field label={t('common.reason')}><Select value={reason} onChange={(e) => setReason(e.target.value)}>{REPORT_REASONS.map((r) => <option key={r} value={r}>{t(`chat.reasons.${r}`)}</option>)}</Select></Field>
          <Field label={t('common.details')} hint={t('common.optional')}><Textarea maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} /></Field>
          <Button className="w-full" variant="danger" loading={send.isPending} onClick={() => send.mutate()}>{t('common.submit')}</Button>
        </div>
      )}
    </Modal>
  );
}

function PeopleModal({ conv, open, onClose, onReport }: { conv: Conversation; open: boolean; onClose: () => void; onReport: (userId: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: async ({ id, blocked }: { id: string; blocked: boolean }) => (blocked ? api.delete(`/blocks/${id}`) : api.post('/blocks', { user_id: id })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['convs'] }),
  });
  return (
    <Modal open={open} onClose={onClose} title={t('chat.people')}>
      <div className="space-y-4">
        {toggle.isError && <Alert tone="danger">{errorMessage(toggle.error, t)}</Alert>}
        <ul className="divide-y divide-border">
          {conv.participants.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="flex items-center gap-2"><Dot on={p.online} /><span className="font-medium">{p.name}</span>{p.blocked_by_me && <Badge tone="danger">{t('chat.blockedBadge')}</Badge>}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => onReport(p.id)}>{t('chat.reportUser')}</Button>
                <Button size="sm" variant={p.blocked_by_me ? 'secondary' : 'danger'} loading={toggle.isPending && toggle.variables?.id === p.id} onClick={() => toggle.mutate({ id: p.id, blocked: p.blocked_by_me })}>{t(p.blocked_by_me ? 'chat.unblock' : 'chat.block')}</Button>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-fg">{t('chat.blockHelp')}</p>
      </div>
    </Modal>
  );
}

function Thread({ conv, onBack }: { conv: Conversation; onBack: () => void }) {
  const { t } = useTranslation();
  const systemText = useSystemText();
  const me = useAuth((s) => s.me)!;
  const qc = useQueryClient();
  const { connected, typingIn, sendTyping } = useLive();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [people, setPeople] = useState(false);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const lastTyping = useRef(0);
  const key = ['msgs', conv.id];

  const history = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<MessagePage> => {
      const items = (await api.get<ChatMessage[]>(`/conversations/${conv.id}/messages`, { params: { before: pageParam ?? undefined, limit: PAGE_SIZE } })).data;
      return { items, more: items.length === PAGE_SIZE };
    },
    getNextPageParam: (last) => (last.more ? last.items[0]?.id : undefined),
    refetchOnMount: 'always',
    refetchInterval: connected ? false : 10_000, // live socket down: poll
  });
  const messages = flatten(history.data as MessagePages | undefined);
  const newest = messages.at(-1)?.id;
  const oldest = messages[0]?.id;

  // stay at the bottom for new messages; keep the reading position when older ones are added above
  const height = useRef(0);
  useLayoutEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [newest]);
  useLayoutEffect(() => { const el = box.current; if (el && height.current) { el.scrollTop += el.scrollHeight - height.current; height.current = 0; } }, [oldest]);
  const loadOlder = () => { height.current = box.current?.scrollHeight ?? 0; void history.fetchNextPage(); };

  // a message that arrives while the conversation is on screen is read
  useEffect(() => {
    const mark = () => {
      if (conv.unread > 0 && document.visibilityState === 'visible') {
        void api.post(`/conversations/${conv.id}/read`).then(() => { qc.invalidateQueries({ queryKey: ['convs'] }); qc.invalidateQueries({ queryKey: ['unread'] }); }).catch(() => {});
      }
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [conv.id, conv.unread, newest, qc]);

  const send = useMutation({
    mutationFn: async (file: File | null) => {
      if (!file) return (await api.post<ChatMessage>(`/conversations/${conv.id}/messages`, { body: text })).data;
      const form = new FormData();
      form.append('file', file);
      form.append('body', text);
      return (await api.post<ChatMessage>(`/conversations/${conv.id}/attachments`, form, { timeout: 60_000 })).data;
    },
    onSuccess: (m) => {
      setText('');
      setProblem('');
      qc.setQueryData<MessagePages>(key, (d) => appendMessage(d, m));
      qc.invalidateQueries({ queryKey: ['convs'] });
    },
    onError: (e) => setProblem(errorMessage(e, t)),
  });
  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) return setProblem(t('errors.invalid_image'));
    if (file.size > MAX_PHOTO_BYTES) return setProblem(t('errors.file_too_large'));
    send.mutate(file);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); if (text.trim() && !send.isPending) send.mutate(null); };

  const names = new Map(conv.participants.map((p) => [p.id, p.name]));
  const typers = typingIn(conv.id).map((id) => names.get(id)).filter(Boolean);
  const link = conv.context_id ? contextPath[conv.kind]?.(conv.context_id) : undefined;
  const online = conv.participants.filter((p) => p.online).length;
  const attachment = (m: ChatMessage, i: number, thumb: boolean) => `/conversations/${m.conversation_id}/messages/${m.id}/attachments/${i}${thumb ? '?thumb=true' : ''}`;

  return (
    <>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <button type="button" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg hover:bg-muted md:hidden" onClick={onBack} aria-label={t('common.back')}><ArrowLeft className="h-5 w-5" /></button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{conv.title ?? '—'}</p>
          <p className="truncate text-xs text-muted-fg" aria-live="polite">
            {typers.length ? t('chat.typing', { name: typers.join(', ') }) : online ? t('chat.online') : t('chat.offline')}
            {conv.context_label && <> · {link ? <Link to={link} className="text-primary underline-offset-2 hover:underline">{conv.context_label}</Link> : conv.context_label}</>}
          </p>
        </div>
        <button type="button" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg hover:bg-muted" onClick={() => setPeople(true)} aria-label={t('chat.people')}><MoreVertical className="h-5 w-5" /></button>
      </div>

      <div ref={box} className="flex-1 space-y-2 overflow-y-auto p-4" role="log" aria-label={t('msg.title')} tabIndex={0}>
        {history.hasNextPage && <div className="text-center"><Button size="sm" variant="ghost" loading={history.isFetchingNextPage} onClick={loadOlder}>{t('chat.older')}</Button></div>}
        {history.isLoading && <Loading rows={3} className="h-12" />}
        {history.isError && <ErrorState error={history.error} onRetry={() => void history.refetch()} />}
        {history.isSuccess && !messages.length && <p className="text-center text-sm text-muted-fg">{t('chat.start')}</p>}
        {messages.map((m) => {
          if (m.is_system) return <p key={m.id} className="text-center text-xs text-muted-fg">— {systemText(m)} —</p>;
          const mine = m.sender_id === me.id;
          return (
            <div key={m.id} className={clsx('group flex items-end gap-1', mine && 'justify-end')}>
              <div className={clsx('max-w-[80%] space-y-1.5 rounded-2xl px-3.5 py-2 text-sm', mine ? 'bg-primary text-primary-fg' : 'bg-muted')}>
                {!mine && conv.participants.length > 1 && <p className="text-xs font-semibold">{names.get(m.sender_id ?? '')}</p>}
                {Array.from({ length: m.attachment_count }, (_, i) => <PrivateImage key={i} path={attachment(m, i, true)} alt={t('chat.photo')} className="max-h-60 rounded-lg" onClick={() => setZoom(attachment(m, i, false))} />)}
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                <p className={clsx('text-[10px]', mine ? '' : 'text-muted-fg')}>{dateFmt(m.created_at)}</p>
              </div>
              {!mine && <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted-fg opacity-60 hover:bg-muted hover:opacity-100 focus-visible:opacity-100" onClick={() => setReport({ target_type: 'message', target_id: m.id })} aria-label={t('chat.reportMessage')}><Flag className="h-3.5 w-3.5" /></button>}
            </div>
          );
        })}
      </div>

      {problem && <div className="px-3 pb-2"><Alert tone="danger">{problem}</Alert></div>}
      {conv.can_send ? (
        <form className="flex items-center gap-2 border-t border-border p-3" onSubmit={submit}>
          <label className={clsx('grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-lg border border-border hover:bg-muted focus-within:border-primary', send.isPending && 'pointer-events-none opacity-55')}>
            <ImagePlus className="h-5 w-5" aria-hidden />
            <span className="sr-only">{t('chat.attach')}</span>
            <input type="file" accept={PHOTO_TYPES.join(',')} className="sr-only" disabled={send.isPending} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <Input
            value={text}
            maxLength={4000}
            aria-label={t('msg.type')}
            placeholder={t('msg.type')}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value && Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); sendTyping(conv.id); }
            }}
          />
          <Button loading={send.isPending} disabled={!text.trim()} aria-label={t('msg.send')}><Send className="h-4 w-4" /><span className="hidden sm:inline">{t('msg.send')}</span></Button>
        </form>
      ) : <p className="border-t border-border p-4 text-center text-sm text-muted-fg">{t('errors.chat_blocked')}</p>}

      <PeopleModal conv={conv} open={people} onClose={() => setPeople(false)} onReport={(id) => { setPeople(false); setReport({ target_type: 'user', target_id: id }); }} />
      <ReportModal target={report} onClose={() => setReport(null)} />
      <Modal open={!!zoom} onClose={() => setZoom(null)} title={t('chat.photo')}>{zoom && <PrivateImage path={zoom} alt={t('chat.photo')} className="mx-auto max-h-[70vh] rounded-lg" />}</Modal>
    </>
  );
}

export function MessagesPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const { connected } = useLive();
  const convs = useQuery({ queryKey: ['convs'], queryFn: async () => (await api.get<Conversation[]>('/conversations')).data, refetchInterval: connected ? 60_000 : 15_000 });
  // ?c=<conversation> or ?context=<order / listing id>
  const context = params.get('context');
  const active = convs.data?.find((c) => c.id === params.get('c') || (!!context && c.context_id === context)) ?? null;
  const open = (id: string | null) => setParams(id ? { c: id } : {}, { replace: true });
  return (
    <div>
      <h1 className="sr-only">{t('msg.title')}</h1>
      {convs.isError && <div className="mb-3"><ErrorState error={convs.error} onRetry={() => void convs.refetch()} /></div>}
      <div className="card grid h-[calc(100dvh-13rem)] min-h-[26rem] grid-rows-[minmax(0,1fr)] overflow-hidden md:grid-cols-[300px_minmax(0,1fr)]">
        <div className={clsx('overflow-y-auto border-border md:border-r', active && 'hidden md:block')}>
          <ConversationList items={convs.data ?? []} loading={convs.isLoading} active={active?.id ?? null} onOpen={open} />
        </div>
        <div className={clsx('min-h-0 min-w-0 flex-col', active ? 'flex' : 'hidden md:flex')}>
          {active ? <Thread key={active.id} conv={active} onBack={() => open(null)} /> : <div className="grid flex-1 place-items-center p-6 text-center text-muted-fg">{t('msg.pick')}</div>}
        </div>
      </div>
    </div>
  );
}
