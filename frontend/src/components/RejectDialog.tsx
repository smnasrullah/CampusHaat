/** Refusing an order as a shop: the buyer is owed a reason. */
import '@/i18n/later';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Field, Modal, Textarea } from '@/components/ui';

export function RejectDialog({ open, onClose, onReject }: { open: boolean; onClose: () => void; onReject: (reason: string) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const ok = reason.trim().length >= 3;
  const submit = (e: FormEvent) => { e.preventDefault(); setChecked(true); if (ok) onReject(reason.trim()); };
  return (
    <Modal open={open} onClose={onClose} title={t('order.counter.rejectTitle')}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field label={t('order.counter.rejectReason')} error={checked && !ok ? t('order.counter.rejectShort') : undefined}><Textarea rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Button variant="danger" className="w-full">{t('order.counter.rejectYes')}</Button>
      </form>
    </Modal>
  );
}
