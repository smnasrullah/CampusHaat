import '@/i18n/audit';
import '@/i18n/later';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Alert, Avatar, Badge, Button, Chip, EmptyState, ErrorState, Loading } from '@/components/ui';
import { num } from '@/i18n';
import { api, errorMessage, type SupportReportRow, type SupportReportStatus } from '@/lib/api';
import { useLive } from '@/lib/realtime';
import { toast } from '@/lib/toast';
import { useAuth } from '@/store/auth';
import { listTime } from './fmt';
import { Thread } from './Thread';
import { supportConversation } from './util';

const FILTERS = ['all', 'open', 'in_progress', 'resolved', 'mine'] as const;
type Filter = (typeof FILTERS)[number];
const TONE: Record<SupportReportStatus, 'warn' | 'primary' | 'success'> = { open: 'warn', in_progress: 'primary', resolved: 'success' };
const QUICK = ['received', 'moreInfo', 'payment', 'fixed', 'closing'] as const;

interface Counts { open: number; in_progress: number; resolved: number }

/** The query string of GET /admin/support/reports for a filter. */
const paramsOf = (f: Filter) => (f === 'mine' ? { assignee: 'me' } : f === 'all' ? {} : { status: f });

/**
 * Admin Inbox -> Reports: the "Report to admin" tickets. The list shows category, account, state and assignee, never the
 * text; opening one opens the account's support chat (audited by the API) with quick replies and the ticket's controls.
 */
export function AdminReports() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useAuth((s) => s.me);
  const { connected } = useLive();
  const [params, setParams] = useSearchParams();
  const filter = (FILTERS as readonly string[]).includes(params.get('f') ?? '') ? (params.get('f') as Filter) : 'open';
  const activeId = params.get('r');
  const [picked, setPicked] = useState<SupportReportRow | null>(null);

  const list = useQuery({
    queryKey: ['admin', 'support', 'reports', filter],
    refetchInterval: connected ? 60_000 : 15_000, // the 'support' socket event refreshes it at once
    queryFn: async () => (await api.get<SupportReportRow[]>('/admin/support/reports', { params: paramsOf(filter) })).data,
  });
  const counts = useQuery({
    queryKey: ['admin', 'support', 'reports-counts'],
    refetchInterval: connected ? 60_000 : 15_000,
    queryFn: async () => (await api.get<Counts>('/admin/support/reports/counts')).data,
  });
  const rows = list.data ?? [];
  const active = rows.find((r) => r.id === activeId) ?? (picked?.id === activeId ? picked : null);
  const set = (next: Record<string, string | null>) => setParams((p) => {
    const q = new URLSearchParams(p);
    for (const [k, v] of Object.entries(next)) (v === null ? q.delete(k) : q.set(k, v));
    return q;
  }, { replace: true });

  const change = useMutation({
    mutationFn: async (body: { status?: SupportReportStatus; assignee_id?: string | null }) => (await api.patch<SupportReportRow>(`/admin/support/reports/${activeId}`, body)).data,
    onSuccess: (row) => {
      setPicked(row);
      toast.success(t('admin.support.reports.updated'));
      void qc.invalidateQueries({ queryKey: ['admin', 'support'] });
    },
  });
  const label = (f: Filter) => {
    const n = f === 'open' || f === 'in_progress' || f === 'resolved' ? counts.data?.[f] : undefined;
    const name = f === 'all' ? t('admin.support.reports.all') : f === 'mine' ? t('admin.support.reports.mine') : t(`admin.support.reports.status.${f}`);
    return n === undefined ? name : `${name} (${num(n)})`;
  };
  const quickReplies = QUICK.map((k) => ({ id: k, label: t(`admin.support.quick.items.${k}.title`), text: t(`admin.support.quick.items.${k}.text`) }));

  return (
    <div>
      <p className="mb-3 text-sm text-muted-fg">{counts.data?.open ? `${t('admin.support.reports.waitingCount', { n: num(counts.data.open) })} · ` : ''}{t('admin.support.reports.sub')}</p>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('admin.support.reports.statusLabel')}>
        {FILTERS.map((f) => <Chip key={f} selected={f === filter} onClick={() => set({ f: f === 'open' ? null : f, r: null })}>{label(f)}</Chip>)}
      </div>
      <div className="card grid h-[calc(100dvh-17rem)] min-h-[26rem] grid-rows-[minmax(0,1fr)] overflow-hidden md:grid-cols-[320px_minmax(0,1fr)]">
        <div className={clsx('min-h-0 overflow-y-auto border-border md:border-r', activeId && 'hidden md:block')}>
          {list.isError && !list.data ? <div className="p-3"><ErrorState compact error={list.error} onRetry={() => void list.refetch()} /></div>
            : list.isLoading ? <div className="p-3"><Loading rows={4} className="h-14" /></div>
              : !rows.length ? <div className="p-3"><EmptyState title={t('admin.support.reports.empty')} /></div>
                : (
                  <ul aria-label={t('admin.support.reports.list')}>
                    {rows.map((r) => (
                      <li key={r.id}>
                        <button type="button" onClick={() => { setPicked(r); set({ r: r.id }); change.reset(); }} aria-current={r.id === activeId ? 'true' : undefined}
                          className={clsx('flex w-full items-center gap-3 border-b border-border px-3 py-3 text-left hover:bg-muted focus-visible:bg-muted', r.id === activeId && 'bg-primary/10')}>
                          <Avatar name={r.account_name} size={40} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{r.account_name}</span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-fg">
                              <Badge>{t(`report.categories.${r.category}`)}</Badge>
                              <span>{t(`role.${r.account_type}`)} · {listTime(r.created_at)}</span>
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-muted-fg">{r.assignee_name ?? t('admin.support.reports.nobody')}</span>
                          </span>
                          <Badge tone={TONE[r.status]}>{t(`admin.support.reports.status.${r.status}`)}</Badge>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
        </div>
        <div className={clsx('min-h-0 min-w-0 flex-col', activeId ? 'flex' : 'hidden md:flex')}>
          {active ? (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-sm">
                <Badge>{t(`report.categories.${active.category}`)}</Badge>
                <Badge tone={TONE[active.status]}>{t(`admin.support.reports.status.${active.status}`)}</Badge>
                <span className="min-w-0 flex-1 truncate text-muted-fg">{t('admin.support.reports.assignee')}: {active.assignee_name ?? t('admin.support.reports.nobody')}</span>
                {active.assignee_id === me?.id
                  ? <Button size="sm" variant="ghost" loading={change.isPending} onClick={() => change.mutate({ assignee_id: null })}>{t('admin.support.reports.unassign')}</Button>
                  : <Button size="sm" variant="secondary" loading={change.isPending} onClick={() => change.mutate({ assignee_id: me?.id })}>{t('admin.support.reports.assignToMe')}</Button>}
                {active.status === 'resolved'
                  ? <Button size="sm" variant="secondary" loading={change.isPending} onClick={() => change.mutate({ status: 'open' })}>{t('admin.support.reports.reopen')}</Button>
                  : <Button size="sm" loading={change.isPending} onClick={() => change.mutate({ status: 'resolved' })}>{t('admin.support.reports.resolve')}</Button>}
              </div>
              {change.isError && <div className="px-3 pt-2"><Alert tone="danger">{errorMessage(change.error, t)}</Alert></div>}
              <Thread
                key={active.conversation_id} admin quickReplies={quickReplies} onBack={() => set({ r: null })}
                conv={supportConversation({ id: active.conversation_id, account_id: active.account_id, account_name: active.account_name, account_type: active.account_type, last_message_at: active.updated_at })}
              />
            </>
          ) : <div className="grid flex-1 place-items-center p-6 text-center text-muted-fg">{t('admin.support.reports.pick')}</div>}
        </div>
      </div>
    </div>
  );
}
