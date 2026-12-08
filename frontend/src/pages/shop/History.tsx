/** Finished orders: completed, cancelled, rejected and refunded. */
import '@/i18n/shop';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileClock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { EmptyState, LinkButton, OrderStatusBadge, PageHeader, Pagination, QueryState } from '@/components/ui';
import { DataTable } from '@/components/ui/DataTable';
import { dateFmt, num, taka } from '@/i18n';
import { api, type Page } from '@/lib/api';
import { StageTabs } from './Queue';
import type { ShopOrder } from './types';

const SIZE = 20;

export function ShopHistory() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ['shop', 'history', page], placeholderData: keepPreviousData, queryFn: async () => (await api.get<Page<ShopOrder>>('/shop/history', { params: { page, page_size: SIZE } })).data });
  return (
    <div>
      <PageHeader title={t('shop.q.title')} />
      <StageTabs current="history" />
      <QueryState query={query} isEmpty={(d) => d.total === 0} empty={<EmptyState icon={<FileClock className="h-7 w-7" />} title={t('shop.q.historyEmpty')} hint={t('shop.q.historyEmptyHint')} />}>
        {(d) => (
          <div className="space-y-3">
            <DataTable label={t('shop.q.stage.history')} rows={d.items} rowKey={(o) => o.id} actionsLabel={t('common.actions')} onOpen={(o) => nav(`/shop/orders/${o.id}`)}
              actions={(o) => <LinkButton to={`/shop/orders/${o.id}`} size="sm" variant="secondary" aria-label={`${t('shop.print.order')} ${o.order_no}`}>{t('common.view')}</LinkButton>}
              columns={[
                { header: t('shop.print.order'), nowrap: true, cell: (o) => <span className="font-mono text-xs">{o.order_no}</span> },
                { header: t('shop.print.item'), cell: (o) => o.items.map((i) => `${i.title_snapshot} × ${num(i.quantity)}`).join(', ') },
                { header: t('shop.print.buyer'), cell: (o) => o.buyer_first_name },
                { header: t('shop.print.price'), numeric: true, cell: (o) => taka(o.items_total) },
                { header: t('common.status'), cell: (o) => <OrderStatusBadge status={o.status} /> },
                { header: t('common.date'), nowrap: true, cell: (o) => dateFmt(o.created_at) },
              ]} />
            {d.total > SIZE && <Pagination page={page} pages={Math.ceil(d.total / SIZE)} onPage={setPage} />}
          </div>
        )}
      </QueryState>
    </div>
  );
}
