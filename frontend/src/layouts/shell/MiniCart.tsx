import { ShoppingCart, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EmptyArt } from '@/components/art';
import { EmptyState, ErrorState, LinkButton, Loading, Price, QuantityStepper, Sheet } from '@/components/ui';
import { num } from '@/i18n';
import type { CartLine } from '@/lib/api';
import { useCart, useSetCart } from '@/lib/saved';
import { bySeller, lineTotal } from '@/lib/savedCache';

function Line({ line, onNavigate, onRemoved }: { line: CartLine; onNavigate: () => void; onRemoved: (line: CartLine) => void }) {
  const { t } = useTranslation();
  const set = useSetCart();
  const { listing: l, quantity } = line;
  const remove = () => {
    set.mutate({ listing: l, quantity: 0 });
    onRemoved(line);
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

/** The cart in a side panel: one group per seller (each becomes its own order), quantities, remove with an Undo row, and the
 *  way to the cart page, where checkout happens. */
export function MiniCart({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  // fields read here, not only inside the sheet body (TanStack Query tracks what render reads)
  const { data, isError, error, isFetching, refetch } = useCart();
  const set = useSetCart();
  // Undo lives here, not in a toast: a toast sits outside this modal dialog, under it and unreachable
  const [removed, setRemoved] = useState<CartLine[]>([]);
  useEffect(() => { if (!open) setRemoved([]); }, [open]); // a fresh list each time it opens
  const undo = (line: CartLine) => { set.mutate({ listing: line.listing, quantity: line.quantity }); setRemoved((r) => r.filter((x) => x !== line)); };
  const groups = bySeller(data ?? []);
  const removedRows = (
    <div role="status" className="space-y-2 empty:hidden">
      {removed.map((x) => (
        <p key={x.listing.id} className="flex items-center justify-between gap-2 rounded-ui-sm bg-surface-2 px-3 py-1.5 text-sm">
          <span className="min-w-0 truncate">{t('miniCart.removed', { title: x.listing.title })}</span>
          <button type="button" onClick={() => undo(x)} className="btn btn-ghost btn-sm shrink-0 font-semibold text-primary">{t('miniCart.undo')}</button>
        </p>
      ))}
    </div>
  );
  let body;
  if (data === undefined) body = isError ? <ErrorState compact error={error} onRetry={() => void refetch()} retrying={isFetching} /> : <Loading rows={3} className="h-20" />;
  else if (!data.length) body = <div className="space-y-4">{removedRows}<EmptyState art={<EmptyArt kind="cart" />} icon={<ShoppingCart className="h-7 w-7" />} title={t('cart.empty')} action={<LinkButton to="/browse" onClick={onClose}>{t('nav.browse')}</LinkButton>} /></div>;
  else {
    body = (
      <div className="space-y-4">
        {removedRows}
        {groups.length > 1 && <p className="text-xs text-muted-fg">{t('miniCart.onePerSeller')}</p>}
        {groups.map((g, i) => (
          <section key={g[0].listing.seller_id} aria-label={t('miniCart.order', { n: num(i + 1) })}>
            {groups.length > 1 && <h3 className="text-xs font-semibold text-muted-fg">{t('miniCart.order', { n: num(i + 1) })}</h3>}
            <ul className="divide-y divide-border">{g.map((x) => <Line key={x.listing.id} line={x} onNavigate={onClose} onRemoved={(r) => setRemoved((list) => [r, ...list.filter((y) => y.listing.id !== r.listing.id)])} />)}</ul>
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
