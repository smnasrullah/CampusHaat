import '@/i18n/audit';
import { useQuery } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Avatar, Badge, EmptyState, ErrorState, Loading, PageHeader } from '@/components/ui';
import { Tabs } from '@/components/ui/Tabs';
import { num } from '@/i18n';
import { api, type SupportRow } from '@/lib/api';
import { useLive } from '@/lib/realtime';
import { listTime } from './fmt';
import { Thread } from './Thread';
import { AdminReports } from './AdminReports';
import { supportConversation } from './util';

/** Admin Inbox: the chats people started with "Message CampusHaat Admin" and the reports they sent with "Report to admin". */
export function AdminSupport() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'reports' ? 'reports' : 'chats';
  const counts = useQuery({
    queryKey: ['admin', 'support', 'reports-counts'],
    refetchInterval: 60_000,
    queryFn: async () => (await api.get<{ open: number; in_progress: number; resolved: number }>('/admin/support/reports/counts')).data,
  });
  return (
    <div>
      <PageHeader title={t('nav.support')} />
      <Tabs
        label={t('nav.support')} value={tab} className="[&>[role=tabpanel]]:px-0"
        onChange={(id) => setParams(id === 'reports' ? { tab: 'reports' } : {}, { replace: true })}
        tabs={[
          { id: 'chats', label: t('admin.support.tabChats'), panel: <SupportChats /> },
          { id: 'reports', label: t('admin.support.tabReports'), badge: counts.data?.open, panel: <AdminReports /> },
        ]}
      />
    </div>
  );
}

/** Chats people started. Waiting chats first; each opening is audited by the API. */
function SupportChats() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const { connected } = useLive();
  const list = useQuery({
    queryKey: ['admin', 'support'],
    refetchInterval: connected ? 60_000 : 15_000, // the 'support' socket event refreshes it at once
    queryFn: async () => (await api.get<SupportRow[]>('/admin/support')).data,
  });
  const rows = useMemo(() => [...(list.data ?? [])].sort((a, b) => Number(b.waiting) - Number(a.waiting) || (b.last_message_at ?? '').localeCompare(a.last_message_at ?? '')), [list.data]);
  const waiting = rows.filter((r) => r.waiting).length;
  const activeId = params.get('c');
  const active = rows.find((r) => r.id === activeId);
  const open = (id: string | null) => setParams(id ? { c: id } : {}, { replace: true });

  return (
    <div>
      <p className="mb-3 text-sm text-muted-fg">{waiting ? t('admin.support.waitingCount', { n: num(waiting) }) : t('admin.support.sub')}</p>
      <div className="card grid h-[calc(100dvh-17rem)] min-h-[26rem] grid-rows-[minmax(0,1fr)] overflow-hidden md:grid-cols-[320px_minmax(0,1fr)]">
        <div className={clsx('min-h-0 overflow-y-auto border-border md:border-r', activeId && 'hidden md:block')}>
          {list.isError && !list.data ? <div className="p-3"><ErrorState compact error={list.error} onRetry={() => void list.refetch()} /></div>
            : list.isLoading ? <div className="p-3"><Loading rows={4} className="h-14" /></div>
              : !rows.length ? <div className="p-3"><EmptyState title={t('admin.support.empty')} /></div>
                : (
                  <ul>
                    {rows.map((r) => (
                      <li key={r.id}>
                        <button type="button" onClick={() => open(r.id)} aria-current={r.id === activeId ? 'true' : undefined}
                          className={clsx('flex w-full items-center gap-3 border-b border-border px-3 py-3 text-left hover:bg-muted focus-visible:bg-muted', r.id === activeId && 'bg-primary/10')}>
                          <Avatar name={r.account_name} size={40} />
                          <span className="min-w-0 flex-1">
                            <span className={clsx('block truncate', r.waiting ? 'font-bold' : 'font-medium')}>{r.account_name}</span>
                            <span className="block truncate text-xs text-muted-fg">{t(`role.${r.account_type}`)}{r.last_message_at ? ` · ${listTime(r.last_message_at)}` : ''}</span>
                          </span>
                          {r.waiting && <Badge tone="warn">{t('admin.support.waiting')}</Badge>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
        </div>
        <div className={clsx('min-h-0 min-w-0 flex-col', activeId ? 'flex' : 'hidden md:flex')}>
          {active ? <Thread key={active.id} admin conv={supportConversation(active)} onBack={() => open(null)} />
            : <div className="grid flex-1 place-items-center p-6 text-center text-muted-fg">{t('admin.support.pick')}</div>}
        </div>
      </div>
    </div>
  );
}
