import { ShoppingCart, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorState, LinkButton, Loading, Price, QuantityStepper, Sheet } from '@/components/ui';
import { num } from '@/i18n';
import type { CartLine } from '@/lib/api';
import { useCart, useSetCart } from '@/lib/saved';
import { bySeller, lineTotal } from '@/lib/savedCache';
import { toast } from '@/lib/toast';

function Line({ line, onNavigate }: { line: CartLine; onNavigate: () => void }) {
  const { t } = useTranslation();
  const set = useSetCart();
  const { listing: l, quantity } = line;
  const remove = () => {
    set.mutate({ listing: l, quantity: 0 });
    toast.ask(t('miniCart.removed', { title: l.title }), t('miniCart.undo'), () => set.mutate({ listing: l, quantity }));
  };
  return (
    <li className="flex gap-3 py-3">
      {l.images[0]
        ? <img src={l.images[0].thumb_url} alt="" width={56} height={56} loading="lazy" className="h-14 w-14 shrink-0 rounded-ui-sm object-cover" />
        : <div className="h-14 w-14 shrink-0 rounded-ui-sm bg-surface-2" aria-hidden />}
      <div className="min-w-0 flex-1 space-y-1.5">
        <Link to={`/listing/${l.id}`} onClick={onNavigate} className="line-clamp-2 text-sm font-medium hover:underline">{l.title}</Link>
        <Price value={l.price} size="sm" />
        <div className="flex items-center justify-between gap-2">
          <QuantityStepper value={quantity} min={1} max={Math.max(1, l.quantity)} label={`${t('listing.quantity')}: ${l.title}`} onChange={(q) => set.mutate({ listing: l, quantity: q })} />
          <button type="button" onClick={remove} className="icon-btn text-danger" aria-label={`${t('common.remove')}: ${l.title}`}><Trash2 className="h-4 w-4" aria-hidden /></button>
        </div>
      </div>
    </li>
  );
}

/** The cart in a side panel: one group per seller (each becomes its own order), quantities, remove with Undo, and the
 *  way to the cart page, where checkout happens. */
export function MiniCart({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  // fields read here, not only inside the sheet body (TanStack Query tracks what render reads)
  const { data, isError, error, isFetching, refetch } = useCart();
  const groups = bySeller(data ?? []);
  let body;
  if (data === undefined) body = isError ? <ErrorState compact error={error} onRetry={() => void refetch()} retrying={isFetching} /> : <Loading rows={3} className="h-20" />;
  else if (!data.length) body = <EmptyState icon={<ShoppingCart className="h-7 w-7" />} title={t('cart.empty')} action={<LinkButton to="/browse" onClick={onClose}>{t('nav.browse')}</LinkButton>} />;
  else {
    body = (
      <div className="space-y-4">
        {groups.length > 1 && <p className="text-xs text-muted-fg">{t('miniCart.onePerSeller')}</p>}
        {groups.map((g, i) => (
          <section key={g[0].listing.seller_id} aria-label={t('miniCart.order', { n: num(i + 1) })}>
            {groups.length > 1 && <h3 className="text-xs font-semibold text-muted-fg">{t('miniCart.order', { n: num(i + 1) })}</h3>}
            <ul className="divide-y divide-border">{g.map((x) => <Line key={x.listing.id} line={x} onNavigate={onClose} />)}</ul>
          </section>
        ))}
      </div>
    );
  }
  const footer = data?.length ? (
    <div className="space-y-3">
      <p className="flex items-center justify-between text-sm">{t('miniCart.subtotal')}<Price value={lineTotal(data)} size="md" /></p>
      <LinkButton to="/app/cart" onClick={onClose} className="w-full">{t('miniCart.checkout')}</LinkButton>
    </div>
  ) : undefined;
  return <Sheet open={open} onClose={onClose} side="right" title={t('miniCart.title')} footer={footer}>{body}</Sheet>;
}
