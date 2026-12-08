/** A shop's page that anyone can open (/store/:slug): name, district, hours, rating and what is on sale. */
import '@/i18n/shop';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Clock, MapPin, Store } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { ListingCard } from '@/components/shared';
import { Badge, EmptyState, LinkButton, Loading, Pagination, QueryState, Rating } from '@/components/ui';
import { num } from '@/i18n';
import { api, errorCode, type ListingBase } from '@/lib/api';
import { weekdayName } from '@/lib/weekdays';

export interface Hours { days: number[]; open: string; close: string }
interface ShopPage {
  slug: string; name: string; district: { name_en: string; name_bn: string | null } | null; description: string | null; opening_hours: Hours | null;
  rating: number; rating_count: number; items: ListingBase[]; total: number; page: number; page_size: number;
}

export function StorePage({ slug }: { slug: string }) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['store', slug, page], placeholderData: keepPreviousData, retry: (n, e) => errorCode(e) !== 'shop_not_found' && n < 2,
    queryFn: async () => (await api.get<ShopPage>(`/public/shops/${encodeURIComponent(slug)}`, { params: { page } })).data,
  });
  if (query.isError && errorCode(query.error) === 'shop_not_found') {
    return <EmptyState icon={<Store className="h-7 w-7" />} title={t('errors.shop_not_found')} action={<LinkButton to="/browse">{t('nav.browse')}</LinkButton>} />;
  }
  return (
    <QueryState query={query} loading={<Loading rows={3} className="h-40" />}>
      {(s) => (
        <div className="space-y-6">
          <header className="card space-y-3 p-5">
            <h1 className="break-words text-2xl font-bold sm:text-3xl">{s.name}</h1>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {s.district && <Badge><MapPin className="h-3.5 w-3.5" aria-hidden />{(i18n.language === 'bn' && s.district.name_bn) || s.district.name_en}</Badge>}
              {s.rating_count ? <Rating value={s.rating} count={s.rating_count} /> : <span className="text-muted-fg">{t('listing.noRating')}</span>}
            </div>
            {s.opening_hours && (
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted-fg">
                <Clock className="h-4 w-4 shrink-0" aria-hidden />
                <span>{s.opening_hours.days.map((d) => weekdayName(d, i18n.language)).join(', ')}</span>
                <span className="tabular-nums">{`${s.opening_hours.open}–${s.opening_hours.close}`}</span>
              </p>
            )}
            {s.description && <p className="max-w-prose whitespace-pre-line break-words leading-relaxed">{s.description}</p>}
          </header>
          <section aria-labelledby="items-h" className="space-y-4">
            <h2 id="items-h" className="text-lg font-semibold">{t('store.items', { n: num(s.total) })}</h2>
            {s.items.length ? (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {s.items.map((l) => <li key={l.id}><ListingCard l={l} /></li>)}
              </ul>
            ) : <EmptyState icon={<Store className="h-7 w-7" />} title={t('store.empty')} />}
            {s.total > s.page_size && <Pagination page={s.page} pages={Math.ceil(s.total / s.page_size)} onPage={setPage} />}
          </section>
        </div>
      )}
    </QueryState>
  );
}

export function StoreRoute() {
  const { slug } = useParams();
  return <StorePage key={slug} slug={slug!} />;
}
