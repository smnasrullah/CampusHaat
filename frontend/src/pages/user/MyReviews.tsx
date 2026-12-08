/** Reviews this account wrote, and reviews about it, newest first, each leading back to the order or contract. */
import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { StarsGiven } from '@/components/StarsGiven';
import { dateFmt } from '@/i18n';
import { useMyReviews } from '@/lib/myReviews';

export function MyReviewsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const received = params.get('tab') === 'received';
  const query = useMyReviews(received);
  return (
    <div>
      <PageHeader title={t('nav.myReviews')} />
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t('review.which')}>
        {[false, true].map((about) => <button type="button" key={String(about)} aria-pressed={received === about} onClick={() => setParams(about ? { tab: 'received' } : {}, { replace: true })} className="chip min-h-11">{t(about ? 'review.aboutMe' : 'review.byMe')}</button>)}
      </div>
      <QueryState query={query} loading={<Loading rows={3} className="h-24" />} empty={<EmptyState icon={<Star className="h-7 w-7" />} title={t(received ? 'review.emptyReceived' : 'review.empty')} hint={t('review.emptyHint')} action={<LinkButton to="/app/orders">{t('nav.orders')}</LinkButton>} />}>
        {(data) => (
          <ul className="space-y-3">
            {data.map((r) => (
              <li key={r.id} data-entity-id={r.id} className="card space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-words font-semibold">{r.other_name}</p>
                  <StarsGiven n={r.rating} />
                </div>
                {r.comment && <p className="whitespace-pre-line break-words text-sm">{r.comment}</p>}
                <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-fg">
                  <Link className="inline-flex min-h-11 items-center break-words text-primary underline" to={`/app/${r.context === 'contract' ? 'contracts' : 'orders'}/${r.context_id}`}>{r.about}</Link>
                  <span>{dateFmt(r.created_at)}</span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
