/** "Are you sure?" for anything that cannot be taken back with one tap. Esc, the backdrop and Cancel all say no. */
import { useTranslation } from 'react-i18next';
import { Button, Modal } from './index';

export function ConfirmDialog({ open, onClose, onConfirm, title, body, confirmLabel, danger, busy }: {
  open: boolean; onClose: () => void; onConfirm: () => void; title: string; body: string; confirmLabel: string; danger?: boolean; busy?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-4">
        <p className="text-sm text-muted-fg">{body}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="button" variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  );
}
