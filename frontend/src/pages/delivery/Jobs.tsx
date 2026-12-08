/** My deliveries: the ones still running, and the finished or cancelled ones. */
import { useQuery } from '@tanstack/react-query';
import { History, Truck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EmptyState, LinkButton, Loading, OrderStatusBadge, PageHeader, QueryState } from '@/components/ui';
import { dateFmt, taka } from '@/i18n';
import { api, type Order } from '@/lib/api';
import { isClosed } from '@/lib/orderFilters';
import '@/i18n/courier';
import { DeliveryRoute } from './Route';

function JobList({ past }: { past: boolean }) {
  const { t } = useTranslation();
  const jobs = useQuery({ queryKey: ['d-jobs'], queryFn: async () => (await api.get<Order[]>('/delivery/my-jobs')).data, refetchInterval: past ? false : 20000 });
  const shown = jobs.data?.filter((o) => isClosed(o.status) === past);
  const empty = past
    ? <EmptyState icon={<History className="h-7 w-7" />} title={t('courier.jobs.noPast')} hint={t('courier.jobs.noPastHint')} />
    : <EmptyState icon={<Truck className="h-7 w-7" />} title={t('courier.jobs.none')} hint={t('courier.jobs.noneHint')} action={<LinkButton to="/delivery/requests" size="lg">{t('nav.requests')}</LinkButton>} />;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title={t(past ? 'nav.history' : 'nav.activeDeliveries')} />
      <QueryState query={jobs} loading={<Loading rows={3} className="h-36" />} isEmpty={() => !shown?.length} empty={empty}>
        {() => (
          <ul className="space-y-3">
            {shown!.map((o) => (
              <li key={o.id}>
                <Link to={`/delivery/jobs/${o.id}`} className="card card-hover block space-y-3 p-4">
                  <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono text-sm text-muted-fg">{o.order_no}</span><OrderStatusBadge status={o.status} /></span>
                  <span className="block break-words font-semibold">{o.items.map((i) => i.title_snapshot).join(', ')}</span>
                  <DeliveryRoute pickup={o.pickup_area_id ?? null} drop={o.drop_area_id ?? null} />
                  <span className="flex items-center justify-between gap-2 text-sm"><span className="text-muted-fg">{dateFmt(o.created_at)}</span><span className="text-lg font-bold text-primary">{taka(o.courier_net ?? o.delivery_fee)}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}

export const DeliveryJobs = () => <JobList past={false} />;
export const DeliveryHistory = () => <JobList past />;
