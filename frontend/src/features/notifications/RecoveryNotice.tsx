import { useMutation } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui';
import { useVerificationMethods } from '@/components/verification';
import { dateFmt } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import type { Notice } from './api';

/**
 * "A recovery of your account was approved": the owner, signed in here, can cancel it (after saying yes), and when
 * Gmail codes are off the request was started with a recovery key, so the page that finishes it is linked too.
 */
export function RecoveryNotice({ n, text, onLeave, onRead }: { n: Notice; text: string; onLeave?: () => void; onRead: () => void }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const methods = useVerificationMethods();
  const emailOff = methods.data?.some((m) => m.key === 'email_otp' && !m.enabled) ?? false;
  const rid = /^[0-9a-f-]{36}$/i.test(n.payload.recovery_id ?? '') ? n.payload.recovery_id : null;
  const cancel = useMutation({ mutationFn: () => api.post(`/me/recovery/${rid}/cancel`), onSuccess: onRead });
  return (
    <div className={clsx('space-y-2 rounded-lg px-2 py-3 text-sm', !n.read && 'font-semibold')}>
      <p className="flex gap-2">
        <span className={clsx('mt-2 h-2 w-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-primary')} aria-hidden />
        <span className="min-w-0 break-words">{!n.read && <span className="sr-only">{t('notice.new')}: </span>}{text}<span className="block text-xs font-normal text-muted-fg">{dateFmt(n.created_at)}</span></span>
      </p>
      <div className="space-y-2 pl-4 font-normal">
        {cancel.isSuccess ? <p role="status" className="text-success">{t('notice.recoveryCancelled')}</p>
          : rid && (asking ? (
            <div className="space-y-2" role="group" aria-label={t('notice.recoveryCancelAsk')}>
              <p>{t('notice.recoveryCancelAsk')}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>{t('notice.recoveryCancelYes')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>{t('notice.recoveryCancelNo')}</Button>
              </div>
            </div>
          ) : <Button size="sm" variant="danger" onClick={() => setAsking(true)}>{t('notice.recoveryCancel')}</Button>)}
        {cancel.isError && <p role="alert" className="text-danger">{errorMessage(cancel.error, t)}</p>}
        {emailOff && <Link to="/recover/complete" onClick={() => { onRead(); onLeave?.(); }} className="link block">{t('auth.recoverFinishLink')}</Link>}
      </div>
    </div>
  );
}
