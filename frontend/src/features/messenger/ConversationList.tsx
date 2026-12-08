import { clsx } from 'clsx';
import { BellOff, Headset, Search, Settings, SquarePen } from 'lucide-react';
import { useRef, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyArt } from '@/components/art';
import { Avatar, Button, EmptyState, ErrorState, Input, Loading } from '@/components/ui';
import { num } from '@/i18n';
import type { Conversation } from '@/lib/api';
import { listTime } from './fmt';
import { useSystemText } from './MessageBubble';
import { isMuted } from './util';

export type Box = 'chats' | 'requests';

function usePreview() {
  const { t } = useTranslation();
  const systemText = useSystemText();
  return (c: Conversation): string => {
    const m = c.last_message;
    if (!m) return c.request_state === 'pending' ? t('chat.requestPreview') : '';
    if (m.deleted) return t('chat.removed');
    if (m.is_system) return systemText(m);
    return m.body || (m.attachment_count ? t('chat.photo') : '');
  };
}

/** One conversation: avatar, name, account type, preview, time, unread. Also the quick messenger's rows. */
export function ConversationRow({ c, active, onOpen }: { c: Conversation; active: boolean; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const preview = usePreview();
  const online = c.kind !== 'support' && c.participants.some((p) => p.online);
  const title = c.kind === 'support' ? t('chat.adminName') : c.title ?? '—';
  return (
    <li>
      <button type="button" onClick={() => onOpen(c.id)} aria-current={active ? 'true' : undefined}
        className={clsx('flex w-full items-center gap-3 border-b border-border px-3 py-3 text-left transition hover:bg-muted focus-visible:bg-muted', active && 'bg-primary/10')}>
        <span className="relative shrink-0">
          <Avatar name={title} src={c.participants.length === 1 ? c.participants[0].avatar_url : null} size={40} />
          {online && <span role="img" aria-label={t('chat.online')} className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card bg-success" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={clsx('min-w-0 flex-1 truncate', c.unread > 0 ? 'font-bold' : 'font-medium')}>{title}</span>
            {c.kind !== 'support' && c.participants.length === 1 && <span className="shrink-0 rounded-full bg-muted px-1.5 text-[10px] font-medium text-muted-fg">{t(`role.${c.participants[0].account_type}`)}</span>}
            {c.last_message_at && <time dateTime={c.last_message_at} className="shrink-0 text-[11px] text-muted-fg">{listTime(c.last_message_at)}</time>}
          </span>
          {(c.kind !== 'direct' && c.kind !== 'support') && <span className="block truncate text-xs text-muted-fg">{t(`chat.kind.${c.kind}`)}{c.context_label ? ` · ${c.context_label}` : ''}</span>}
          <span className="flex items-center gap-2">
            <span className={clsx('min-w-0 flex-1 truncate text-xs', c.unread > 0 ? 'font-medium text-fg' : 'text-muted-fg', c.last_message?.deleted && 'italic')}>{preview(c)}</span>
            {isMuted(c) && <BellOff className="h-3.5 w-3.5 shrink-0 text-muted-fg" aria-label={t('chat.muted')} />}
            {c.unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-fg" aria-label={t('chat.unread', { n: num(c.unread) })}>{num(c.unread)}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

export interface ListProps {
  items: Conversation[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  active: string | null;
  onOpen: (id: string) => void;
  box: Box;
  onBox: (b: Box) => void;
  requests: number;
  q: string;
  onQ: (q: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  onNew: () => void;
  onSupport: () => void;
  supportBusy: boolean;
  onSettings: () => void;
}

/** The left panel: Chats / Requests tabs, the search box, the conversations. */
export function ConversationList(p: ListProps) {
  const { t } = useTranslation();
  const tabs = useRef<Record<Box, HTMLButtonElement | null>>({ chats: null, requests: null });
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const to: Box = p.box === 'chats' ? 'requests' : 'chats';
    p.onBox(to);
    tabs.current[to]?.focus();
  };
  const tab = (id: Box, label: string, count?: number) => (
    <button key={id} ref={(el) => { tabs.current[id] = el; }} type="button" role="tab" id={`msg-tab-${id}`} aria-selected={p.box === id} aria-controls="msg-list" tabIndex={p.box === id ? 0 : -1} onClick={() => p.onBox(id)}
      className={clsx('flex min-h-10 flex-1 items-center justify-center gap-2 border-b-2 text-sm font-semibold', p.box === id ? 'border-primary text-fg' : 'border-transparent text-muted-fg hover:text-fg')}>
      {label}
      {!!count && <span className="rounded-full bg-primary px-1.5 text-xs font-bold text-primary-fg" aria-label={t('chat.requestsCount', { n: num(count) })}>{num(count)}</span>}
    </button>
  );
  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-border px-2 py-2">
        <h2 className="flex-1 px-2 text-lg font-bold">{t('msg.title')}</h2>
        <button type="button" className="icon-btn" onClick={p.onNew} aria-label={t('msg.newChat')} title={t('msg.newChat')}><SquarePen className="h-5 w-5" aria-hidden /></button>
        <button type="button" className="icon-btn" onClick={p.onSettings} aria-label={t('chat.settingsTitle')} title={t('chat.settingsTitle')}><Settings className="h-5 w-5" aria-hidden /></button>
      </div>
      <div className="relative px-3 pt-3">
        <Search className="pointer-events-none absolute left-6 top-1/2 mt-1.5 h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden />
        <Input ref={p.searchRef} type="search" className="pl-9" value={p.q} onChange={(e) => p.onQ(e.target.value)} aria-label={t('msg.search')} placeholder={t('msg.search')} aria-keyshortcuts="Control+K Meta+K" />
      </div>
      <div role="tablist" aria-label={t('msg.title')} className="mt-2 flex border-b border-border px-3" onKeyDown={onKey}>
        {tab('chats', t('msg.tabChats'))}
        {tab('requests', t('msg.tabRequests'), p.requests)}
      </div>
      <div id="msg-list" role="tabpanel" aria-labelledby={`msg-tab-${p.box}`} className="min-h-0 flex-1 overflow-y-auto">
        {p.error ? <div className="p-3"><ErrorState compact error={p.error} onRetry={p.onRetry} /></div>
          : p.loading ? <div className="p-3"><Loading rows={4} className="h-14" /></div>
            : !p.items.length ? (
              <div className="p-3">
                {p.q ? <p className="p-4 text-center text-sm text-muted-fg">{t('msg.noResults')}</p>
                  : p.box === 'requests' ? <EmptyState title={t('msg.noRequests')} hint={t('msg.noRequestsHint')} />
                    : <EmptyState art={<EmptyArt kind="chat" />} title={t('msg.empty')} hint={t('msg.emptyHint')} action={<Button size="sm" onClick={p.onNew}>{t('msg.newChat')}</Button>} />}
              </div>
            ) : <ul>{p.items.map((c) => <ConversationRow key={c.id} c={c} active={p.active === c.id} onOpen={p.onOpen} />)}</ul>}
      </div>
      <div className="border-t border-border p-2">
        <Button variant="secondary" size="sm" className="w-full" loading={p.supportBusy} onClick={p.onSupport}><Headset className="h-4 w-4" aria-hidden />{t('msg.support')}</Button>
      </div>
    </div>
  );
}
