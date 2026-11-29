/** Contract pieces shared by the two parties' workspace and the admin's read-only dispute view. */
import { Download } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dateFmt, num, taka } from '@/i18n';
import { api, errorMessage, type ContractSummary, type ContractWorkspace, type Milestone, type Submission } from '@/lib/api';
import { Alert, Badge, Button } from './ui';

type Tone = 'muted' | 'primary' | 'success' | 'warn' | 'danger';
const CONTRACT_TONE: Record<string, Tone> = { active: 'primary', completed: 'success', cancelled: 'muted', disputed: 'danger' };
const MILESTONE_TONE: Record<string, Tone> = { proposed: 'warn', pending: 'primary', submitted: 'warn', revision_requested: 'danger', approved: 'warn', paid: 'success', cancelled: 'muted' };

export function ContractStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return <Badge tone={CONTRACT_TONE[status] ?? 'muted'}>{t(`contract.status.${status}`)}</Badge>;
}

export function MilestoneCounts({ counts }: { counts: ContractSummary['milestones'] }) {
  const { t } = useTranslation();
  const entries = Object.entries(counts);
  if (!entries.length) return <span className="text-xs text-muted-fg">{t('contract.noMilestones')}</span>;
  return <span className="flex flex-wrap gap-1.5">{entries.map(([s, n]) => <Badge key={s} tone={MILESTONE_TONE[s]}>{t(`contract.milestoneStatus.${s}`)}: {num(n ?? 0)}</Badge>)}</span>;
}

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${num(Math.max(1, Math.round(bytes / 1024)))} KB` : `${num(Math.round((bytes / 1024 / 1024) * 10) / 10)} MB`);

/** Files sit behind authentication: fetched with the access token, then saved under their original name. */
function Files({ base, submission }: { base: string; submission: Submission }) {
  const { t } = useTranslation();
  const [err, setErr] = useState('');
  const save = async (index: number, name: string) => {
    setErr('');
    try {
      const r = await api.get(`${base}/submissions/${submission.id}/files/${index}`, { responseType: 'blob', timeout: 120_000 });
      const url = URL.createObjectURL(r.data as Blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (x) {
      setErr(errorMessage(x, t));
    }
  };
  return (
    <div className="space-y-1">
      {submission.files.map((f, i) => (
        <button key={i} type="button" className="flex max-w-full items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-left text-xs hover:border-primary" onClick={() => void save(i, f.name)}>
          <Download className="h-3.5 w-3.5 shrink-0" /><span className="min-w-0 break-all">{f.name}</span><span className="shrink-0 text-muted-fg">{size(f.size)}</span>
        </button>
      ))}
      {err && <Alert tone="danger">{err}</Alert>}
    </div>
  );
}

export function MilestoneBody({ m, base }: { m: Milestone; base: string }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words font-semibold">{m.title}</h3>
          <p className="text-sm"><b className="text-primary">{taka(m.amount)}</b>{m.due_date && <span className="text-muted-fg"> · {t('contract.due', { date: dateFmt(m.due_date) })}</span>}</p>
        </div>
        <Badge tone={MILESTONE_TONE[m.status]}>{t(`contract.milestoneStatus.${m.status}`)}</Badge>
      </div>
      {m.description && <p className="whitespace-pre-line break-words text-sm text-muted-fg">{m.description}</p>}
      {m.submissions.length > 0 && (
        <ol className="space-y-2">
          {m.submissions.map((s, i) => (
            <li key={s.id} className="space-y-2 rounded-lg bg-muted/60 p-3">
              <p className="text-xs font-medium text-muted-fg">{t('contract.submissionNo', { n: num(i + 1) })} · {dateFmt(s.created_at)}</p>
              {s.note && <p className="whitespace-pre-line break-words text-sm">{s.note}</p>}
              <Files base={base} submission={s} />
            </li>
          ))}
        </ol>
      )}
      {m.paid_at && (
        <p className="text-sm">
          {t('contract.paidRecord', { method: t(`contract.method.${m.paid_method}`), date: dateFmt(m.paid_at) })}
          {m.paid_trx_id && <span className="font-mono"> · {m.paid_trx_id}</span>}
          <span className={m.payment_confirmed_at ? ' text-success' : ' text-warn'}> · {t(m.payment_confirmed_at ? 'contract.confirmed' : 'contract.unconfirmed')}</span>
        </p>
      )}
    </>
  );
}

export function Timeline({ w }: { w: ContractWorkspace }) {
  const { t } = useTranslation();
  const titles = new Map(w.milestone_list.map((m) => [m.id, m.title]));
  const who = (actor: string | null) => (actor === 'client' ? w.client_name : actor === 'freelancer' ? w.freelancer_name : t('role.admin'));
  return (
    <div className="card space-y-3 p-5">
      <h2 className="font-semibold">{t('contract.timeline')}</h2>
      {!w.events.length && <p className="text-sm text-muted-fg">{t('common.noResults')}</p>}
      <ol className="space-y-3 border-l border-border pl-4">
        {w.events.map((e, i) => (
          <li key={i} className="text-sm">
            <p className="break-words font-medium">{t(`contract.event.${e.action}`)}{e.milestone_id && <span className="font-normal"> · {titles.get(e.milestone_id)}</span>}</p>
            <p className="text-xs text-muted-fg">{who(e.actor)} · {dateFmt(e.created_at)}</p>
            {e.note && e.action !== 'payment_recorded' && <p className="mt-1 whitespace-pre-line break-words text-muted-fg">{e.note}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Totals({ w }: { w: ContractWorkspace }) {
  const { t } = useTranslation();
  const items = [['contract.bid', w.amount], ['contract.agreed', w.agreed_total], ['contract.paid', w.paid_total]] as const;
  return (
    <dl className="grid grid-cols-3 gap-2">
      {items.map(([k, v]) => <div key={k} className="card p-3 sm:p-4"><dt className="text-xs text-muted-fg">{t(k)}</dt><dd className="break-words text-base font-bold tabular-nums sm:text-xl">{taka(v)}</dd></div>)}
    </dl>
  );
}

/** A button that asks once more before doing something that cannot be taken back. */
export function ConfirmButton({ label, onConfirm, loading, variant = 'primary' }: { label: string; onConfirm: () => void; loading?: boolean; variant?: 'primary' | 'secondary' | 'danger' }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button size="sm" variant={variant} loading={loading} onClick={() => setAsking(true)}>{label}</Button>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={variant} loading={loading} onClick={() => { setAsking(false); onConfirm(); }}>{t('common.confirm')}: {label}</Button>
      <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>{t('common.cancel')}</Button>
    </span>
  );
}
