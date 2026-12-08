/**
 * The Messages icon: recent conversations, find a person and start a chat (a stranger: a message request), and read
 * and answer a conversation without leaving the page. At the icon on wide screens, a sheet on phones. "Open full
 * messenger" goes to /app/messages (the same conversation when one is open). Opening a chat marks what is shown read
 * (Thread does that, as in the full messenger).
 */
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, SquarePen } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EmptyArt } from '@/components/art';
import { Button, EmptyState, ErrorState, Loading } from '@/components/ui';
import { num } from '@/i18n';
import { api, type Conversation } from '@/lib/api';
import { useUnreadCounts } from '@/lib/realtime';
import { ConversationRow } from './ConversationList';
import { PeopleFinder } from './PeopleSearch';
import { Thread } from './Thread';

const RECENT = 8;
type View = { kind: 'list' } | { kind: 'find' } | { kind: 'chat'; id: string };

function OpenChat({ id, onBack }: { id: string; onBack: () => void }) {
  const one = useQuery({ queryKey: ['convs', 'one', id], queryFn: async () => (await api.get<Conversation>(`/conversations/${id}`)).data });
  if (one.isError) return <div className="p-3"><ErrorState compact error={one.error} onRetry={() => void one.refetch()} /></div>;
  if (!one.data) return <div className="p-3"><Loading rows={3} className="h-12" /></div>;
  return <Thread conv={one.data} onBack={onBack} compact />;
}

/** titled: the container (the phone's sheet) already shows "Messages" as its title, so the list does not repeat it. */
export function QuickMessenger({ onLeave, titled }: { onLeave?: () => void; titled?: boolean }) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>({ kind: 'list' });
  const { requests } = useUnreadCounts();
  const list = useQuery({
    queryKey: ['convs', 'list', 'chats', ''],
    enabled: view.kind === 'list',
    queryFn: async () => (await api.get<Conversation[]>('/conversations', { params: { box: 'chats' } })).data,
  });
  const full = view.kind === 'chat' ? `/app/messages?c=${view.id}` : '/app/messages';
  const fullLink = <Link to={full} onClick={onLeave} className="link text-sm">{t('msg.openFull')}</Link>;

  if (view.kind === 'chat') {
    return (
      <div className="flex h-[min(34rem,calc(100dvh-8rem))] flex-col">
        <div className="flex min-h-0 flex-1 flex-col"><OpenChat id={view.id} onBack={() => setView({ kind: 'list' })} /></div>
        <div className="border-t border-border px-3 py-2 text-right">{fullLink}</div>
      </div>
    );
  }
  if (view.kind === 'find') {
    return (
      <div className="flex max-h-[min(34rem,calc(100dvh-8rem))] flex-col">
        <div className="flex items-center gap-1 border-b border-border px-2 py-2">
          <button type="button" className="icon-btn" onClick={() => setView({ kind: 'list' })} aria-label={t('common.back')}><ArrowLeft className="h-5 w-5" aria-hidden /></button>
          <h2 className="font-semibold">{t('chat.findPeople')}</h2>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3"><PeopleFinder compact onOpen={(id) => setView({ kind: 'chat', id })} /></div>
      </div>
    );
  }
  const rows = list.data?.slice(0, RECENT) ?? [];
  return (
    <div className="flex max-h-[min(34rem,calc(100dvh-8rem))] flex-col">
      <div className="flex items-center gap-1 border-b border-border px-2 py-2">
        {titled
          ? <Button variant="ghost" size="sm" onClick={() => setView({ kind: 'find' })}><SquarePen className="h-4 w-4" aria-hidden />{t('msg.newChat')}</Button>
          : <>
            <h2 className="flex-1 px-2 font-semibold">{t('msg.title')}</h2>
            <button type="button" className="icon-btn" onClick={() => setView({ kind: 'find' })} aria-label={t('msg.newChat')} title={t('msg.newChat')}><SquarePen className="h-5 w-5" aria-hidden /></button>
          </>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.isError ? <div className="p-3"><ErrorState compact error={list.error} onRetry={() => void list.refetch()} /></div>
          : !list.data ? <div className="p-3"><Loading rows={4} className="h-14" /></div>
            : !rows.length ? <div className="p-3"><EmptyState art={<EmptyArt kind="chat" />} title={t('msg.empty')} hint={t('msg.emptyHint')} action={<Button size="sm" onClick={() => setView({ kind: 'find' })}>{t('msg.newChat')}</Button>} /></div>
              : <ul aria-label={t('msg.recent')}>{rows.map((c) => <ConversationRow key={c.id} c={c} active={false} onOpen={(id) => setView({ kind: 'chat', id })} />)}</ul>}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
        {requests > 0 ? <Link to="/app/messages?box=requests" onClick={onLeave} className="link text-sm">{t('msg.requestsWaiting', { count: requests, n: num(requests) })}</Link> : <span />}
        {fullLink}
      </div>
    </div>
  );
}

export default QuickMessenger;
