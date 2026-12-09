/** Pieces every admin page uses: the polled list, actions (with idempotency for money), the filtered table and
 *  the "give a reason" dialog. */
import '@/i18n/audit';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, EmptyState, Field, Input, Loading, Modal, QueryState, Textarea } from '@/components/ui';
import { SavedViews } from '@/components/dash/SavedViews';
import { DataTable, type SortState } from '@/components/ui/DataTable';
import { currentLang, num } from '@/i18n';
import { api, errorCode, errorMessage, idem, newIdemKey } from '@/lib/api';
import { toast } from '@/lib/toast';

export function useAdminList<T>(key: string, path: string, params?: object) {
  return useQuery({ queryKey: ['admin', key, params], queryFn: async () => (await api.get<T[]>(path, { params })).data, refetchInterval: 20000 });
}

type ActVars = { path: string; body?: object; money?: boolean };

export function useAct() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  // money actions carry an Idempotency-Key: one per action (path), reused if the admin retries after an error or
  // a lost response, dropped once it succeeded -> a double click or a retry can never pay twice
  const keys = useRef<Record<string, string>>({});
  const [stepOpen, setStepOpen] = useState(false);
  const [stepErr, setStepErr] = useState('');
  const stepping = useRef(false); // the request in flight is the retry with the code typed in the dialog
  const m = useMutation({
    mutationFn: async ({ path, body, money }: ActVars) => {
      const cfg = money ? idem((keys.current[path] ??= newIdemKey())) : undefined;
      return (await api.post(path, body, cfg)).data;
    },
    onSuccess: (_d, v) => {
      delete keys.current[v.path];
      setErr(''); setStepErr(''); setStepOpen(false); waiting.current = null; stepping.current = false;
      toast.success(t('admin.done')); qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => {
      if (stepping.current) setStepErr(errorMessage(e, t));
      else if (errorCode(e) === 'step_up_required') { setErr(''); setStepErr(''); setStepOpen(true); }
      else setErr(errorMessage(e, t));
    },
  });
  // the action the server answered with step_up_required: sent again, with the code, once the admin types it
  const waiting = useRef<{ v: ActVars; options?: Parameters<typeof m.mutate>[1] } | null>(null);
  const mutate: typeof m.mutate = (v, options) => {
    waiting.current = { v, options };
    stepping.current = false;
    m.mutate(v, options);
  };
  const stepUp = {
    open: stepOpen,
    error: stepErr,
    submit: (code: string) => {
      const w = waiting.current;
      if (!w) return;
      stepping.current = true;
      m.mutate({ ...w.v, body: { ...w.v.body, totp_code: code } }, w.options);
    },
    cancel: () => {
      const w = waiting.current;
      if (w) delete keys.current[w.v.path]; // nothing was done: a later attempt is a new request
      waiting.current = null; stepping.current = false; setStepOpen(false); setStepErr(''); m.reset();
    },
  };
  return { ...m, mutate, err, stepUp };
}

type TableProps<T> = Omit<ComponentProps<typeof DataTable<T>>, 'rows' | 'actionsLabel'> & {
  query: ReturnType<typeof useAdminList<T>>;
  empty: string;
  /** What the filter box looks in. Omit to hide the box. */
  find?: (row: T) => string;
  /** Rows to keep, for filters the page draws itself (chips). */
  filter?: (row: T) => boolean;
  /** Next step offered when there is nothing to list. */
  emptyAction?: ReactNode;
  /** Gives the table a "Views" menu: filter and sort saved by name in this browser. */
  viewsKey?: string;
};

export function AdminTable<T>({ query, empty, find, filter, emptyAction, viewsKey, ...table }: TableProps<T>) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortState | null>(null);
  const refresh = <Button variant="secondary" loading={query.isFetching} onClick={() => void query.refetch()}>{t('common.refresh')}</Button>;
  return (
    <QueryState query={query} loading={<Loading rows={6} className="h-10" />} empty={<EmptyState title={empty} action={emptyAction ?? refresh} />}>
      {(data) => {
        const kept = filter ? data.filter(filter) : data;
        const rows = find && q ? kept.filter((r) => find(r).toLowerCase().includes(q.toLowerCase())) : kept;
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
export function ReasonModal({ title, hint, busy, error, onSubmit, onClose, children, submitLabel, tone = 'danger', maxLength = 500 }: { title: string; hint?: string; busy: boolean; error?: string; onSubmit: (reason: string) => void; onClose: () => void; children?: ReactNode; submitLabel?: string; tone?: 'danger' | 'primary'; maxLength?: number }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <Modal open onClose={onClose} title={title}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3) onSubmit(reason.trim()); }}>
        {children}
        <Field label={t('common.reason')} hint={hint ?? t('admin.reasonHint')}><Textarea rows={3} maxLength={maxLength} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button variant={tone} className="w-full" disabled={reason.trim().length < 3} loading={busy}>{submitLabel ?? title}</Button>
      </form>
    </Modal>
  );
}

/** "3 hours ago" in the current language: whole minutes under an hour, whole hours under a day, then whole days. */
export function ageLabel(iso: string, now = Date.now(), lang: string = currentLang()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'always' });
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  if (minutes < 24 * 60) return rtf.format(-Math.floor(minutes / 60), 'hour');
  return rtf.format(-Math.floor(minutes / (24 * 60)), 'day');
}
