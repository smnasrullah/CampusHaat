import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { dateFmt, num, taka } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { notificationLink, type Notice } from '@/lib/notificationLink';
import { useUnreadNotifications } from '@/lib/realtime';
import { Button, EmptyState, Modal, QueryState } from './ui';
import { useVerificationMethods } from './verification';

export const COUNT = 'grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-danger-fg';

export function NotificationBell() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const unread = useUnreadNotifications();
  const list = useQuery({ queryKey: ['notif-unread', 'list'], enabled: open, queryFn: async () => (await api.get<Notice[]>('/notifications')).data });
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['notif-unread'] }) });

  /** The payload is a handful of strings written by the server; money, statuses and roles are shown in this language. */
  const text = (n: Notice) => {
    const p = n.payload;
    return t(`notice.${n.type}`, {
      ...p,
      amount: p.amount ? taka(p.amount) : '',
      status: p.status ? t(`order.status.${p.status}`) : '',
      role: p.role ? t(`role.${p.role}`) : '',
      action: p.action ? t(`contract.event.${p.action}`) : '',
      rating: p.rating ? num(p.rating) : '',
      defaultValue: t('notice.other'),
    });
  };

  return (
    <>
      <button type="button" className="icon-btn" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="sr-only">{unread > 0 ? `${t('nav.notifications')} (${num(unread)})` : t('nav.notifications')}</span>
        <Bell className="h-[18px] w-[18px]" aria-hidden />
        {unread > 0 && <span className={clsx('absolute right-1 top-1', COUNT)} aria-hidden>{num(unread)}</span>}
      </button>
      <Modal variant="sheet" open={open} onClose={() => setOpen(false)} title={t('nav.notifications')}>
        <div className="space-y-3">
          {unread > 0 && <Button size="sm" variant="secondary" loading={readAll.isPending} onClick={() => readAll.mutate()}>{t('notice.readAll')}</Button>}
          <QueryState query={list} empty={<EmptyState title={t('notice.empty')} hint={t('notice.emptyHint')} />}>
            {(rows) => (
              <ul className="divide-y divide-border">
                {rows.map((n) => n.type === 'recovery_approved' ? (
                  <li key={n.id}><RecoveryNotice n={n} text={text(n)} onLeave={() => setOpen(false)} /></li>
                ) : (
                  <li key={n.id}>
                    <Link to={notificationLink(n)} onClick={() => setOpen(false)} className={clsx('block rounded-lg px-2 py-3 text-sm hover:bg-muted', !n.read && 'font-semibold')}>
                      <span className="flex gap-2">
                        <span className={clsx('mt-2 h-2 w-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-primary')} aria-hidden />
                        <span className="min-w-0 break-words">{!n.read && <span className="sr-only">{t('notice.new')}: </span>}{text(n)}<span className="block text-xs font-normal text-muted-fg">{dateFmt(n.created_at)}</span></span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
          <Link to="/app/settings/notifications" onClick={() => setOpen(false)} className="link block py-2 text-sm">{t('nav.notificationSettings')}</Link>
        </div>
      </Modal>
    </>
  );
}

/**
 * "A recovery of your account was approved": the owner, signed in here, can cancel it (after saying yes), and when
 * Gmail codes are off the request was started with a recovery key, so the page that finishes it is linked too.
 */
function RecoveryNotice({ n, text, onLeave }: { n: Notice; text: string; onLeave: () => void }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const methods = useVerificationMethods();
  const emailOff = methods.data?.some((m) => m.key === 'email_otp' && !m.enabled) ?? false;
  const rid = /^[0-9a-f-]{36}$/i.test(n.payload.recovery_id ?? '') ? n.payload.recovery_id : null;
  const cancel = useMutation({ mutationFn: () => api.post(`/me/recovery/${rid}/cancel`) });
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
        {emailOff && <Link to="/recover/complete" onClick={onLeave} className="link block">{t('auth.recoverFinishLink')}</Link>}
      </div>
    </div>
  );
}
