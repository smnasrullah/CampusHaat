/** Stock and warn-level numbers edited where they are shown: type, press Enter. */
import '@/i18n/shop';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { toast } from '@/lib/toast';

interface Item { id: string; title: string; quantity: number; low_stock_at: number | null }

function useRefresh() {
  const qc = useQueryClient();
  return () => { for (const key of ['shop', 'my-listings', 'listing', 'dashboard']) void qc.invalidateQueries({ queryKey: [key] }); };
}

function NumberForm({ value, label, placeholder, optional, busy, onSave }: {
  value: number | null; label: string; placeholder?: string; optional?: boolean; busy: boolean; onSave: (n: number | null) => void;
}) {
  const { t } = useTranslation();
  const shown = value === null ? '' : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const n = text.trim() === '' ? null : Number(text);
  const valid = n === null ? !!optional : Number.isInteger(n) && n >= 0 && n <= 1000;
  const changed = text.trim() !== shown;
  const submit = (e: FormEvent) => { e.preventDefault(); if (changed && valid) onSave(n); };
  return (
    <form onSubmit={submit} noValidate className="inline-flex items-center gap-1">
      <input type="number" inputMode="numeric" min={0} max={1000} className="input !w-24 text-right tabular-nums" aria-label={label} aria-invalid={changed && !valid} placeholder={placeholder}
        value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setText(shown); }} />
      {/* holds its place while hidden, so the row does not jump when a number is typed */}
      <button type="submit" className={`icon-btn text-primary ${changed ? '' : 'invisible'}`} disabled={busy || !valid} aria-label={`${t('common.save')}: ${label}`}><Check className="h-5 w-5" aria-hidden /></button>
    </form>
  );
}

/** Sends the number the screen showed with the new one: a sale made meanwhile refuses the change (409). */
export function StockInput({ item }: { item: Item }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const send = (quantity: number, expected: number) => api.patch(`/listings/${item.id}`, { quantity, expected_quantity: expected });
  const failed = (e: unknown) => { refresh(); toast.error(errorMessage(e, t)); };
  const save = useMutation({
    mutationFn: async ({ to, from }: { to: number; from: number }) => send(to, from),
    onSuccess: (_, { to, from }) => {
      refresh();
      toast.ask(t('shop.inv.saved', { title: item.title, n: num(to) }), t('mine.undo'), () => void send(from, to).then(refresh, failed));
    },
    onError: failed,
  });
  return <NumberForm value={item.quantity} label={t('shop.inv.stockOf', { title: item.title })} busy={save.isPending} onSave={(n) => n !== null && save.mutate({ to: n, from: item.quantity })} />;
}

export function LevelInput({ item, fallback }: { item: Item; fallback: number }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const save = useMutation({
    mutationFn: async (low_stock_at: number | null) => api.patch(`/listings/${item.id}`, { low_stock_at }),
    onSuccess: () => { refresh(); toast.success(t('shop.inv.levelSaved', { title: item.title })); },
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  return <NumberForm value={item.low_stock_at} optional placeholder={num(fallback)} label={t('shop.inv.levelOf', { title: item.title })} busy={save.isPending} onSave={(n) => save.mutate(n)} />;
}
