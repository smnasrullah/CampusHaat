import { Heart, Minus, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import CheckoutModal from '@/components/CheckoutModal';
import { ListingCard, LISTING_GRID } from '@/components/shared';
import { Alert, Badge, Button, EmptyState, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { num, taka } from '@/i18n';
import { apiResourceUrl, type CartLine } from '@/lib/api';
import { useCart, useSetCart, useWishlist } from '@/lib/saved';
import { bySeller, lineTotal } from '@/lib/savedCache';
import { useAuth } from '@/store/auth';

export function WishlistPage() {
  const { t } = useTranslation();
  const query = useWishlist();
  const grid = `${LISTING_GRID} md:grid-cols-3 lg:grid-cols-4`;
  return (
    <div>
      <PageHeader title={t('nav.wishlist')} />
      <QueryState query={query} loading={<Loading rows={4} grid={grid} className="aspect-[3/4]" />}
        empty={<EmptyState icon={<Heart className="h-7 w-7" />} title={t('wishlist.empty')} hint={t('wishlist.emptyHint')} action={<LinkButton to="/browse">{t('nav.browse')}</LinkButton>} />}>
        {(items) => <div className={grid}>{items.map((l) => <ListingCard key={l.id} l={l} heading="h2" />)}</div>}
      </QueryState>
    </div>
  );
}

function Line({ line }: { line: CartLine }) {
  const { t } = useTranslation();
  const set = useSetCart();
  const { listing: l, quantity } = line;
  const gone = l.status !== 'active' || l.quantity < 1;
  const change = (q: number) => set.mutate({ listing: l, quantity: q, announce: q === 0 });
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      {l.images[0] ? <img src={apiResourceUrl(l.images[0].thumb_url)} alt="" width={64} height={64} loading="lazy" className="h-16 w-16 rounded-lg object-cover" /> : <div className="h-16 w-16 rounded-lg bg-muted" />}
      <div className="min-w-0 flex-1 basis-40">
        <Link to={`/listing/${l.id}`} className="link break-words">{l.title}</Link>
        <p className="text-sm tabular-nums">{taka(l.price)}</p>
        {gone ? <Badge tone="danger">{t('listing.soldOut')}</Badge> : quantity > l.quantity && <Badge tone="warn">{t('listing.inStock', { n: num(l.quantity) })}</Badge>}
      </div>
      <div className="flex items-center gap-1">
        <button type="button" className="icon-btn border border-field-border" disabled={quantity <= 1} onClick={() => change(quantity - 1)} aria-label={`${t('cart.less')}: ${l.title}`}><Minus className="h-4 w-4" aria-hidden /></button>
        <span className="w-8 text-center tabular-nums" aria-live="polite" aria-label={t('listing.quantity')}>{num(quantity)}</span>
        <button type="button" className="icon-btn border border-field-border" disabled={gone || quantity >= l.quantity} onClick={() => change(quantity + 1)} aria-label={`${t('cart.more')}: ${l.title}`}><Plus className="h-4 w-4" aria-hidden /></button>
        <button type="button" className="icon-btn text-danger" onClick={() => change(0)} aria-label={`${t('common.remove')}: ${l.title}`}><Trash2 className="h-4 w-4" aria-hidden /></button>
      </div>
    </li>
  );
}

export function CartPage() {
  const { t } = useTranslation();
  const active = useAuth((s) => s.me?.status === 'active');
  const query = useCart();
  const [checkout, setCheckout] = useState<CartLine[] | null>(null);
  if (!active) return <EmptyState icon={<ShoppingCart className="h-7 w-7" />} title={t('errors.kyc_required')} action={<LinkButton to="/app/kyc">{t('kyc.bannerCta')}</LinkButton>} />;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={t('nav.cart')} sub={t('cart.sub')} />
      <QueryState query={query} empty={<EmptyState icon={<ShoppingCart className="h-7 w-7" />} title={t('cart.empty')} action={<LinkButton to="/browse">{t('nav.browse')}</LinkButton>} />}>
        {(lines) => (
          <div className="space-y-4">
            {bySeller(lines).map((group) => {
              const buyable = group.filter((x) => x.listing.status === 'active' && x.listing.quantity >= x.quantity);
              return (
                <section key={group[0].listing.seller_id} className="card p-4">
                  <ul className="divide-y divide-border">{group.map((x) => <Line key={x.listing.id} line={x} />)}</ul>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                    <p>{t('checkout.total')}: <b className="tabular-nums">{taka(lineTotal(buyable))}</b></p>
                    <Button disabled={!buyable.length} onClick={() => setCheckout(buyable)}>{t('cart.checkout')}</Button>
                  </div>
                  {buyable.length < group.length && <div className="mt-3"><Alert>{t('cart.skipped')}</Alert></div>}
                </section>
              );
            })}
          </div>
        )}
      </QueryState>
      {checkout && <CheckoutModal lines={checkout} onClose={() => setCheckout(null)} />}
    </div>
  );
}
