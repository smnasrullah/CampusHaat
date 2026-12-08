/** Paper for the counter: one list of everything to pick, or one order's slip. No buyer contact details. The sheet is
 *  drawn outside the app and is the only thing a printer sees (index.css `.print-sheet`). */
import '@/i18n/shop';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { dateFmt, num, taka } from '@/i18n';
import type { ShopOrder } from './types';

export type Sheet = { kind: 'pick'; orders: ShopOrder[] } | { kind: 'slip'; order: ShopOrder };

function PickList({ orders }: { orders: ShopOrder[] }) {
  const { t } = useTranslation();
  const lines = new Map<string, { title: string; quantity: number; orders: string[] }>();
  for (const o of orders) {
    for (const i of o.items) {
      const line = lines.get(i.listing_id) ?? { title: i.title_snapshot, quantity: 0, orders: [] };
      line.quantity += i.quantity;
      if (!line.orders.includes(o.order_no)) line.orders.push(o.order_no);
      lines.set(i.listing_id, line);
    }
  }
  return (
    <>
      <h1>{t('shop.print.pickTitle')}</h1>
      <table>
        <thead><tr><th>{t('shop.print.item')}</th><th>{t('shop.print.quantity')}</th><th>{t('shop.print.orders')}</th></tr></thead>
        <tbody>
          {[...lines].sort((a, b) => a[1].title.localeCompare(b[1].title)).map(([id, l]) => <tr key={id}><td>{l.title}</td><td data-quantity>{num(l.quantity)}</td><td>{l.orders.join(', ')}</td></tr>)}
        </tbody>
      </table>
    </>
  );
}

function Slip({ order: o }: { order: ShopOrder }) {
  const { t } = useTranslation();
  return (
    <>
      <h1>{t('shop.print.slipTitle')}</h1>
      <p>{t('shop.print.order')}: <b>{o.order_no}</b> ({dateFmt(o.created_at)})</p>
      <p>{t('shop.print.buyer')}: {o.buyer_first_name}</p>
      <table>
        <thead><tr><th>{t('shop.print.item')}</th><th>{t('shop.print.quantity')}</th><th>{t('shop.print.price')}</th></tr></thead>
        <tbody>{o.items.map((i) => <tr key={i.listing_id}><td>{i.title_snapshot}</td><td>{num(i.quantity)}</td><td>{taka(Number(i.unit_price) * i.quantity)}</td></tr>)}</tbody>
      </table>
      {o.fulfillment === 'pickup'
        ? <p>{t('shop.print.total')}: <b>{taka(o.items_total)}</b> ({t('shop.print.paid')})</p>
        : <p>{t('shop.print.delivery')}</p>}
    </>
  );
}

/** `at`: changes on every request, so asking for the same sheet again prints again. */
export function PrintSheet({ sheet, at }: { sheet: Sheet | null; at: number }) {
  useEffect(() => { if (at) window.print(); }, [at]);
  if (!sheet) return null;
  return createPortal(<div className="print-sheet">{sheet.kind === 'pick' ? <PickList orders={sheet.orders} /> : <Slip order={sheet.order} />}</div>, document.body);
}
