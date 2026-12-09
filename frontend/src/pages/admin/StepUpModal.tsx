/** Asks for the admin's authenticator code when the server answered an action with step_up_required (acting on an
 *  admin account, a large payout). The code lives in this dialog's state only: never in a query key or storage. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal } from '@/components/ui';
import { OtpInput } from '@/components/OtpInput';
import '@/i18n/audit';
import type { useAct } from './shared';

export function StepUpModal({ act }: { act: ReturnType<typeof useAct> }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const { open, error, submit, cancel } = act.stepUp;
  const send = () => {
    if (code.length !== 6) return;
    submit(code);
    setCode('');
  };
  // while the code is on its way the action may already be done: the dialog stays until the answer comes
  const close = () => { if (act.isPending) return; setCode(''); cancel(); };
  return (
    <Modal open={open} onClose={close} title={t('adminStepUp.title')}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <p className="text-sm text-muted-fg">{t('adminStepUp.hint')}</p>
        <OtpInput value={code} onChange={setCode} autoFocus label={t('admin.yourCode')} disabled={act.isPending} />
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" disabled={act.isPending} onClick={close}>{t('common.cancel')}</Button>
          <Button type="submit" loading={act.isPending} disabled={code.length !== 6}>{t('common.confirm')}</Button>
        </div>
      </form>
    </Modal>
  );
}
