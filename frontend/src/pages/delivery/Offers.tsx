/** Every offer I sent and what became of it. */
import '@/i18n/courier';
import { useQuery } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, EmptyState, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { dateFmt, num, taka } from '@/i18n';
import { api } from '@/lib/api';
import { STATE_TONE, useAreaName, useWithdraw, type OfferRow } from './common';

export function DeliveryOffers() {
  const { t } = useTranslation();
  const area = useAreaName();
  const withdraw = useWithdraw();
  const query = useQuery({ queryKey: ['d-offers'], queryFn: async () => (await api.get<OfferRow[]>('/delivery/offers')).data, refetchInterval: 30000 });
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title={t('courier.offers.title')} />
      <QueryState query={query} loading={<Loading rows={3} className="h-28" />}
        empty={<EmptyState icon={<Send className="h-7 w-7" />} title={t('courier.offers.empty')} hint={t('courier.offers.emptyHint')} action={<LinkButton to="/delivery/requests" size="lg">{t('nav.requests')}</LinkButton>} />}>
        {(rows) => (
          <ul className="space-y-3">
            {rows.map((o) => (
              <li key={o.id} className="card space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><Badge tone={STATE_TONE[o.state]}>{t(`courier.state.${o.state}`)}</Badge><span className="font-mono text-xs text-muted-fg">{o.order_no} · {dateFmt(o.created_at)}</span></div>
                <p className="break-words font-semibold">{o.items.map((i) => i.title_snapshot).join(', ')}</p>
                <p className="text-sm text-muted-fg">{area(o.pickup_area_id)} → {area(o.drop_area_id)} · <b className="tabular-nums text-fg">{t('courier.offer.line', { fee: taka(o.fee), eta: num(o.eta_minutes) })}</b></p>
                {o.state === 'selected' && <LinkButton to={`/delivery/jobs/${o.order_id}`} size="lg" className="w-full">{t('dash.delivery.openJob')}</LinkButton>}
                {o.state === 'sent' && <Button variant="ghost" size="lg" loading={withdraw.isPending && withdraw.variables === o.id} onClick={() => withdraw.mutate(o.id)}>{t('courier.offer.withdraw')}</Button>}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
