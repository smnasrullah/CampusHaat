/** Proof of handoff: the buyer's 4-digit code, or why there is none. The courier at the door and the shop at its counter
 *  use the same sheet with their own words. */
import '@/i18n/later';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Field, Input, Modal, Textarea } from '@/components/ui';

export type Proof = { code?: string; reason?: string };

export function HandoffSheet({ open, onClose, onDone, at, busy }: { open: boolean; onClose: () => void; onDone: (proof: Proof) => void; at: 'door' | 'counter'; busy?: boolean }) {
  const { t } = useTranslation();
  const [without, setWithout] = useState(false);
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const w = (key: string) => (at === 'door' ? t(`courier.handoff.${key}`) : t(`order.counter.${key}`));
  const ok = without ? reason.trim().length >= 3 : /^\d{4}$/.test(code);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (ok) onDone(without ? { reason: reason.trim() } : { code });
  };
  return (
    <Modal open={open} onClose={onClose} title={w('title')} variant="sheet">
      <form onSubmit={submit} noValidate className="space-y-4">
        {without
          ? <Field label={w('reason')} hint={w('reasonHint')} error={checked && !ok ? w('badReason') : undefined}><Textarea rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          : <Field label={w('code')} hint={w('codeHint')} error={checked && !ok ? w('badCode') : undefined}><Input inputMode="numeric" autoComplete="off" maxLength={4} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="min-h-14 text-center font-mono !text-3xl tracking-[0.4em]" /></Field>}
        <Button size="lg" className="min-h-14 w-full" loading={busy}>{w('confirm')}</Button>
        <Button type="button" variant="ghost" className="min-h-12 w-full" onClick={() => { setWithout(!without); setChecked(false); }}>{w(without ? 'useCode' : 'noCode')}</Button>
      </form>
    </Modal>
  );
}
