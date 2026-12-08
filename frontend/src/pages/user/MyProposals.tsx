/** "Proposals I sent": where each one stands, with a way back to the post or into the contract. */
import { Send } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PostStatusBadge } from '@/components/jobs';
import { Badge, EmptyState, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { dateFmt, num, taka } from '@/i18n';
import { api, type SentProposal } from '@/lib/api';

const TONE: Record<string, 'success' | 'primary' | 'danger' | 'muted'> = { accepted: 'success', shortlisted: 'primary', rejected: 'danger' };

export function MyProposalsPage() {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['proposals', 'mine'], queryFn: async () => (await api.get<SentProposal[]>('/proposals/mine')).data });
  return (
    <div>
      <PageHeader title={t('nav.proposalsSent')} />
      <QueryState query={query} loading={<Loading rows={3} className="h-28" />} empty={<EmptyState icon={<Send className="h-7 w-7" />} title={t('jobs.noneSent')} hint={t('jobs.noneSentHint')} action={<LinkButton to="/jobs">{t('nav.jobBoard')}</LinkButton>} />}>
        {(rows) => (
          <ul className="space-y-3">
            {rows.map((p) => (
              <li key={p.id} data-entity-id={p.posting_id} className="card space-y-2 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="min-w-0 break-words font-semibold">{p.can_open ? <Link className="text-primary underline" to={`/jobs/${p.posting_id}`}>{p.posting_title}</Link> : p.posting_title}</h2>
                  <Badge tone={TONE[p.status] ?? 'muted'}>{t(`jobs.proposalStatus.${p.status}`)}</Badge>
                </div>
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted-fg">{t('jobs.postedBy', { name: p.poster_name })}<PostStatusBadge status={p.posting_status} /></p>
                <p className="text-sm font-bold text-primary">{taka(p.bid_amount)} · {t('jobs.days', { n: num(p.eta_days) })}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted-fg">{dateFmt(p.created_at)}</span>
                  {p.contract_id && <LinkButton size="sm" to={`/app/contracts/${p.contract_id}`}>{t('jobs.openContract')}</LinkButton>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
