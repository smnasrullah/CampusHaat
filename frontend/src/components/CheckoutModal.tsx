import '@/i18n/later';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { num, taka } from '@/i18n';
import { api, errorMessage, type CartLine } from '@/lib/api';
import { lineTotal } from '@/lib/savedCache';
import { DistrictSelect } from './shared';
import { Alert, Button, Field, Input, Modal, Select, Textarea } from './ui';

/** Order the lines of ONE seller. Everything works from the keyboard; Enter in a field places the order. */
export default function CheckoutModal({ onClose, lines, editQuantity }: { onClose: () => void; lines: CartLine[]; editQuantity?: boolean }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [qty, setQty] = useState(1);
  const [f, setF] = useState({ fulfillment: 'delivery', pay: 'cod', area: '', address: '', note: '' });
  const [err, setErr] = useState('');
  const chosen = editQuantity ? [{ ...lines[0], quantity: qty }] : lines;
  const delivery = f.fulfillment === 'delivery';
  const place = useMutation({
    mutationFn: async () => (await api.post<{ id: string }>('/orders', {
      items: chosen.map((x) => ({ listing_id: x.listing.id, quantity: x.quantity })), fulfillment: f.fulfillment, item_payment_method: f.pay,
      drop_area_id: delivery ? f.area || null : null, drop_address: delivery ? f.address : null, note: f.note || null,
    })).data,
    onSuccess: async (o) => {
      await Promise.allSettled(chosen.map((x) => api.delete(`/cart/${x.listing.id}`))); // ordered: no longer "to buy"
      qc.invalidateQueries({ queryKey: ['cart'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      nav(`/app/orders/${o.id}`);
    },
    onError: (e) => setErr(errorMessage(e, t)),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); setErr(''); if (!place.isPending) place.mutate(); };
  const radio = (v: string, title: string, hint: string) => (
    <label className={`flex min-h-14 cursor-pointer gap-3 rounded-[var(--radius)] border p-3 ${f.fulfillment === v ? 'border-primary bg-primary/10' : 'border-field-border/50'}`}>
      <input type="radio" name="fulfillment" className="mt-1 h-4 w-4 accent-[hsl(var(--primary))]" checked={f.fulfillment === v} onChange={() => setF({ ...f, fulfillment: v, pay: v === 'delivery' ? 'cod' : 'cash_at_pickup' })} />
      <span><b className="block text-sm">{title}</b><span className="text-xs text-muted-fg">{hint}</span></span>
    </label>
  );
  return (
    <Modal open onClose={onClose} title={t('checkout.title')}>
      <form onSubmit={submit} className="space-y-4">
        <ul className="space-y-1 text-sm">
          {chosen.map((x) => <li key={x.listing.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{x.listing.title} × {num(x.quantity)}</span><b className="shrink-0 tabular-nums">{taka(Number(x.listing.price) * x.quantity)}</b></li>)}
          {chosen.length > 1 && <li className="flex justify-between border-t border-border pt-1"><span>{t('checkout.total')}</span><b className="tabular-nums">{taka(lineTotal(chosen))}</b></li>}
        </ul>
        {editQuantity && <Field label={t('listing.quantity')}><Input type="number" inputMode="numeric" min={1} max={lines[0].listing.quantity} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value)))} /></Field>}
        <fieldset className="grid gap-2"><legend className="label">{t('checkout.fulfillment')}</legend>{radio('delivery', t('checkout.delivery'), t('checkout.deliveryHint'))}{radio('pickup', t('checkout.pickup'), t('checkout.pickupHint'))}</fieldset>
        {delivery && (
          <>
            <Field label={t('checkout.dropArea')}><DistrictSelect required value={f.area} onChange={(v) => setF({ ...f, area: v })} /></Field>
            <Field label={t('checkout.dropAddress')} hint={t('checkout.addressSeenBy')}><Textarea rows={2} required autoComplete="street-address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          </>
        )}
        {/* same options as backend order_service.ITEM_PAYMENT */}
        <Field label={t('checkout.payment')} hint={f.pay === 'escrow' ? t('checkout.escrowHint') : undefined}><Select value={f.pay} onChange={(e) => setF({ ...f, pay: e.target.value })}>{(delivery ? ['cod', 'escrow'] : ['cash_at_pickup', 'cod']).map((m) => <option key={m} value={m}>{t(`checkout.${m}`)}</option>)}</Select></Field>
        <Field label={t('checkout.note')} hint={t('common.optional')}><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {err && <Alert tone="danger">{err}</Alert>}
        <Button className="w-full" size="lg" loading={place.isPending}>{t('checkout.place')}</Button>
      </form>
    </Modal>
  );
}
