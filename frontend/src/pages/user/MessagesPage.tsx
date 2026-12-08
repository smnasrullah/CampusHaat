import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ErrorState, Alert } from '@/components/ui';
import { ChatSettings } from '@/features/messenger/ChatSettings';
import { ConversationList, type Box } from '@/features/messenger/ConversationList';
import { PeopleSearch } from '@/features/messenger/PeopleSearch';
import { Thread } from '@/features/messenger/Thread';
import { api, errorMessage, type Conversation } from '@/lib/api';
import { useUnreadCounts } from '@/lib/realtime';

/** Messenger: the list and the open conversation side by side from md up, one at a time on a phone. */
export function MessagesPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [box, setBox] = useState<Box>(() => (params.get('box') === 'requests' ? 'requests' : 'chats'));
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [finding, setFinding] = useState(false);
  const [settings, setSettings] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { requests } = useUnreadCounts();
  useEffect(() => { const id = setTimeout(() => setDq(q.trim()), 250); return () => clearTimeout(id); }, [q]);

  const list = useQuery({
    queryKey: ['convs', 'list', box, dq],
    queryFn: async () => (await api.get<Conversation[]>('/conversations', { params: { box, q: dq || undefined } })).data,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === box ? prev : undefined),
  });
  // ?c=<conversation> or ?context=<order / listing id>
  const context = params.get('context');
  const activeId = params.get('c') ?? (context ? list.data?.find((c) => c.context_id === context)?.id ?? null : null);
  const one = useQuery({
    queryKey: ['convs', 'one', activeId],
    enabled: !!activeId,
    queryFn: async () => (await api.get<Conversation>(`/conversations/${activeId}`)).data,
  });
  const open = useCallback((id: string | null) => setParams(id ? { c: id } : {}, { replace: true }), [setParams]);
  const support = useMutation({
    mutationFn: async () => (await api.post<Conversation>('/support/conversation')).data,
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['convs'] }); setBox('chats'); open(c.id); },
  });

  // Ctrl/Cmd+K: search · Alt+↑ / Alt+↓: the previous / next conversation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); return; }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && list.data?.length) {
        e.preventDefault();
        const at = list.data.findIndex((c) => c.id === activeId);
        const next = e.key === 'ArrowDown' ? Math.min(list.data.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1);
        open(list.data[next].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [list.data, activeId, open]);

  const active = one.data ?? null;
  return (
    <div>
      <h1 className="sr-only">{t('msg.title')}</h1>
      {support.isError && <div className="mb-3"><Alert tone="danger">{errorMessage(support.error, t)}</Alert></div>}
      {/* below lg the header is taller and the tab bar is fixed at the bottom: keep the composer above it */}
      <div className="card grid h-[calc(100dvh-20rem)] min-h-[26rem] lg:h-[calc(100dvh-13rem)] grid-rows-[minmax(0,1fr)] overflow-hidden md:grid-cols-[320px_minmax(0,1fr)]">
        <div className={clsx('flex min-h-0 flex-col border-border md:border-r', activeId && 'hidden md:flex')}>
          <ConversationList
            items={list.data ?? []} loading={list.isLoading} error={list.isError && !list.data ? list.error : null} onRetry={() => void list.refetch()}
            active={activeId} onOpen={open} box={box} onBox={setBox} requests={requests} q={q} onQ={setQ} searchRef={searchRef}
            onNew={() => setFinding(true)} onSupport={() => support.mutate()} supportBusy={support.isPending} onSettings={() => setSettings(true)}
          />
        </div>
        <div className={clsx('min-h-0 min-w-0 flex-col', activeId ? 'flex' : 'hidden md:flex')}>
          {active ? <Thread key={active.id} conv={active} onBack={() => open(null)} />
            : activeId && one.isError ? <div className="p-4"><ErrorState error={one.error} onRetry={() => void one.refetch()} /></div>
              : <div className="grid flex-1 place-items-center p-6 text-center text-muted-fg">{t('msg.pick')}</div>}
        </div>
      </div>
      <PeopleSearch open={finding} onClose={() => setFinding(false)} onOpen={(id) => { setBox('chats'); open(id); }} />
      <ChatSettings open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}
