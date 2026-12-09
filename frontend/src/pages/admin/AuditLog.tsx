import { useMutation } from '@tanstack/react-query';
import type { AxiosError } from 'axios';
import { Download, Search } from 'lucide-react';
import '@/i18n/audit';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Input, LinkButton, PageHeader } from '@/components/ui';
import { dateFmt } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { AdminTable, useAdminList } from './shared';

interface AuditRow { id: string; actor_id: string | null; action: string; target: string; ip: string | null; at: string }
interface Filters { action: string; actor: string; target: string; from: string; to: string }
const EMPTY: Filters = { action: '', actor: '', target: '', from: '', to: '' };
const PAGE = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What happened, by whom, to what, when: filters are applied on the server, so any day in the log can be reached. */
export function AdminAudit() {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [f, setF] = useState<Filters>(EMPTY);
  const [offset, setOffset] = useState(0);
  const badActor = draft.actor !== '' && !UUID.test(draft.actor.trim());
  const params = {
    limit: PAGE, offset,
    ...(f.action && { action: f.action.trim() }), ...(f.actor && { actor_id: f.actor.trim() }), ...(f.target && { target_type: f.target.trim() }),
    ...(f.from && { since: `${f.from}T00:00:00Z` }), ...(f.to && { until: `${f.to}T23:59:59Z` }),
  };
  const query = useAdminList<AuditRow>('audit', '/admin/audit-logs', params);
  const [exportErr, setExportErr] = useState('');
  const exportCsv = useMutation({
    mutationFn: async () => {
      const { limit: _l, offset: _o, ...filters } = params;
      return (await api.get<Blob>('/admin/audit-logs.csv', { params: filters, responseType: 'blob' })).data;
    },
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: async (e) => {
      // a blob request gets its JSON error as a blob too: read it, so the admin sees why (the export limit, say)
      const res = (e as AxiosError).response;
      if (res?.data instanceof Blob) res.data = await res.data.text().then((s) => { try { return JSON.parse(s); } catch { return null; } });
      setExportErr(errorMessage(e, t));
    },
  });
  const action = (a: string) => t(`auditAction.${a}`, { defaultValue: a });
  const apply = (e: FormEvent) => { e.preventDefault(); if (badActor) return; setF(draft); setOffset(0); };
  const set = (k: keyof Filters) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const full = (query.data?.length ?? 0) === PAGE;
  return (
    <div>
      <PageHeader title={t('nav.audit')} actions={<Button variant="secondary" loading={exportCsv.isPending} onClick={() => { setExportErr(''); exportCsv.mutate(); }}><Download className="h-4 w-4" aria-hidden />{t('adminAudit.export')}</Button>} />
      {exportErr && <div className="mb-4"><Alert tone="danger">{exportErr}</Alert></div>}
      <form onSubmit={apply} className="card mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6" aria-label={t('dash.audit.filters')}>
        <Field label={t('admin.action')}><Input value={draft.action} onChange={set('action')} placeholder="kyc_approve" maxLength={80} /></Field>
        <Field label={t('dash.audit.actor')} error={badActor ? t('dash.audit.actorBad') : undefined}><Input value={draft.actor} onChange={set('actor')} placeholder="UUID" maxLength={36} className="font-mono text-xs" /></Field>
        <Field label={t('admin.target')}><Input value={draft.target} onChange={set('target')} placeholder="user" maxLength={40} /></Field>
        <Field label={t('dash.audit.from')}><Input type="date" value={draft.from} onChange={set('from')} /></Field>
        <Field label={t('dash.audit.to')}><Input type="date" value={draft.to} onChange={set('to')} /></Field>
        <div className="flex items-end gap-2">
          <Button disabled={badActor}><Search className="h-4 w-4" aria-hidden />{t('dash.audit.apply')}</Button>
          <Button type="button" variant="ghost" onClick={() => { setDraft(EMPTY); setF(EMPTY); setOffset(0); }}>{t('listing.clear')}</Button>
        </div>
      </form>
      <AdminTable query={query} empty={t('admin.empty.audit')} label={t('nav.audit')} rowKey={(a) => a.id} viewsKey="audit" find={(a) => `${action(a.action)} ${a.action} ${a.target} ${a.ip ?? ''}`} emptyAction={<LinkButton to="/admin" variant="secondary">{t('nav.dashboard')}</LinkButton>}
        columns={[
          { header: t('admin.action'), sort: (a) => action(a.action), cell: (a) => <span title={a.action}>{action(a.action)}</span> },
          { header: t('common.date'), nowrap: true, sort: (a) => a.at, cell: (a) => dateFmt(a.at) },
          { header: t('admin.target'), sort: (a) => a.target, cell: (a) => <span className="break-all font-mono text-xs">{a.target}</span> },
          { header: t('security.ip'), cell: (a) => <span className="text-xs">{a.ip ?? '—'}</span> },
        ]} />
      {(offset > 0 || full) && (
        <div className="mt-4 flex items-center justify-center gap-3">
          <Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('dash.audit.newer')}</Button>
          <Button variant="secondary" disabled={!full} onClick={() => setOffset(offset + PAGE)}>{t('dash.audit.older')}</Button>
        </div>
      )}
    </div>
  );
}
