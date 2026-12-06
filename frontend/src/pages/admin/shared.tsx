/** Pieces every admin page uses: the polled list, actions (with idempotency for money), the filtered table and
 *  the "give a reason" dialog. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, EmptyState, Field, Input, Loading, Modal, QueryState, Textarea } from '@/components/ui';
import { SavedViews } from '@/components/dash/SavedViews';
import { DataTable, type SortState } from '@/components/ui/DataTable';
import { num } from '@/i18n';
import { api, errorMessage, idem, newIdemKey } from '@/lib/api';
import { toast } from '@/lib/toast';

export function useAdminList<T>(key: string, path: string, params?: object) {
  return useQuery({ queryKey: ['admin', key, params], queryFn: async () => (await api.get<T[]>(path, { params })).data, refetchInterval: 20000 });
}

export function useAct() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  // money actions carry an Idempotency-Key: one per action (path), reused if the admin retries after an error or
  // a lost response, dropped once it succeeded -> a double click or a retry can never pay twice
  const keys = useRef<Record<string, string>>({});
  const m = useMutation({
    mutationFn: async ({ path, body, money }: { path: string; body?: object; money?: boolean }) => {
      const cfg = money ? idem((keys.current[path] ??= newIdemKey())) : undefined;
      return (await api.post(path, body, cfg)).data;
    },
    onSuccess: (_d, v) => { delete keys.current[v.path]; setErr(''); toast.success(t('admin.done')); qc.invalidateQueries({ queryKey: ['admin'] }); },
    onError: (e) => setErr(errorMessage(e, t)),
  });
  return { ...m, err };
}

type TableProps<T> = Omit<ComponentProps<typeof DataTable<T>>, 'rows' | 'actionsLabel'> & {
  query: ReturnType<typeof useAdminList<T>>;
  empty: string;
  /** What the filter box looks in. Omit to hide the box. */
  find?: (row: T) => string;
  /** Next step offered when there is nothing to list. */
  emptyAction?: ReactNode;
  /** Gives the table a "Views" menu: filter and sort saved by name in this browser. */
  viewsKey?: string;
};

export function AdminTable<T>({ query, empty, find, emptyAction, viewsKey, ...table }: TableProps<T>) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortState | null>(null);
  const refresh = <Button variant="secondary" loading={query.isFetching} onClick={() => void query.refetch()}>{t('common.refresh')}</Button>;
  return (
    <QueryState query={query} loading={<Loading rows={6} className="h-10" />} empty={<EmptyState title={empty} action={emptyAction ?? refresh} />}>
      {(data) => {
        const rows = find && q ? data.filter((r) => find(r).toLowerCase().includes(q.toLowerCase())) : data;
        return (
          <div className="space-y-3">
            {find && (
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-full max-w-xs"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden /><Input type="search" data-shortcut="search" className="!pl-9" aria-label={t('admin.filterRows')} placeholder={t('admin.filterRows')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.blur(); }} /></div>
                <p className="text-sm text-muted-fg" role="status">{t('admin.rowCount', { n: num(rows.length) })}</p>
                {viewsKey && <SavedViews storageKey={viewsKey} current={{ q, sort }} onApply={(v: { q: string; sort: SortState | null }) => { setQ(v.q); setSort(v.sort); }} />}
              </div>
            )}
            {rows.length ? <DataTable pageSize={25} sticky {...table} sort={sort} onSort={setSort} rows={rows} actionsLabel={t('common.actions')} /> : <EmptyState title={t('common.noResults')} action={<Button variant="secondary" onClick={() => setQ('')}>{t('listing.clear')}</Button>} />}
          </div>
        );
      }}
    </QueryState>
  );
}

/** Ask the admin why, then run the action. */
export function ReasonModal({ title, hint, busy, error, onSubmit, onClose, children }: { title: string; hint?: string; busy: boolean; error?: string; onSubmit: (reason: string) => void; onClose: () => void; children?: ReactNode }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <Modal open onClose={onClose} title={title}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3) onSubmit(reason.trim()); }}>
        {children}
        <Field label={t('common.reason')} hint={hint ?? t('admin.reasonHint')}><Textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button variant="danger" className="w-full" disabled={reason.trim().length < 3} loading={busy}>{title}</Button>
      </form>
    </Modal>
  );
}
