/** The shop's items by category. The categories themselves are the platform's; this counts and filters. */
import '@/i18n/shop';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Tags } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EmptyState, LinkButton, PageHeader, QueryState } from '@/components/ui';
import { num } from '@/i18n';
import { api } from '@/lib/api';

interface Count { category_id: string | null; name_en: string | null; name_bn: string | null; total: number; on_sale: number }

export function ShopCategories() {
  const { t, i18n } = useTranslation();
  const query = useQuery({ queryKey: ['shop', 'categories'], queryFn: async () => (await api.get<Count[]>('/shop/categories')).data });
  const name = (c: Count) => (i18n.language === 'bn' ? c.name_bn : c.name_en) ?? t('shop.cat.none');
  const row = (c: Count) => (
    <>
      <span className="min-w-0 flex-1 break-words font-semibold">{name(c)}</span>
      <span className="shrink-0 text-sm text-muted-fg">{t('shop.cat.counts', { total: num(c.total), onSale: num(c.on_sale) })}</span>
    </>
  );
  return (
    <div>
      <PageHeader title={t('shop.cat.title')} sub={t('shop.cat.sub')} />
      <QueryState query={query} isEmpty={(d) => !d.length} empty={<EmptyState icon={<Tags className="h-7 w-7" />} title={t('shop.inv.empty')} hint={t('shop.inv.emptyHint')} action={<LinkButton to="/shop/sell">{t('shop.addListing')}</LinkButton>} />}>
        {(d) => (
          <ul className="card divide-y divide-border">
            {d.map((c) => (
              <li key={c.category_id ?? 'none'}>
                {c.category_id
                  ? <Link to={`/shop/listings?category=${c.category_id}`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-muted">{row(c)}<ChevronRight className="h-4 w-4 shrink-0 text-muted-fg" aria-hidden /></Link>
                  : <div className="flex min-h-14 items-center gap-3 px-4 py-2 pr-11">{row(c)}</div>}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
