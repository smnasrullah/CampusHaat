/** The bell: unread count on the icon; opens the notification list at the bell on wide screens, as a sheet on phones. */
import { Bell } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CountBadge } from '@/components/CountBadge';
import { Loading, Modal, Popover } from '@/components/ui';
import { num } from '@/i18n';
import { useUnreadNotifications } from '@/lib/realtime';
import { useIsWide } from '@/lib/useIsWide';

// the list (and its date and paging code) is fetched the first time the bell opens
const NoticePanel = lazy(() => import('@/features/notifications/NoticePanel'));
const Panel = ({ onLeave, unread, compact }: { onLeave: () => void; unread: number; compact?: boolean }) => (
  <Suspense fallback={<Loading className="h-24" />}><NoticePanel onLeave={onLeave} unreadCount={unread} compact={compact} /></Suspense>
);

function BellIcon({ unread, ...rest }: { unread: number; ref?: React.Ref<HTMLButtonElement> } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { t } = useTranslation();
  return (
    <button type="button" className="icon-btn" aria-haspopup="dialog" {...rest}>
      <span className="sr-only">{unread > 0 ? `${t('nav.notifications')} (${num(unread)})` : t('nav.notifications')}</span>
      <Bell className="h-[18px] w-[18px]" aria-hidden />
      <CountBadge n={unread} size="sm" label="" className="absolute right-0.5 top-0.5" />
    </button>
  );
}

export function NotificationBell() {
  const { t } = useTranslation();
  const unread = useUnreadNotifications();
  const wide = useIsWide('(min-width: 640px)');
  const [open, setOpen] = useState(false);
  if (wide) {
    return (
      <Popover label={t('nav.notifications')} trigger={<BellIcon unread={unread} />}
        className="anim-pop z-[70] w-[26rem] max-w-[calc(100vw-1rem)] rounded-ui-lg border border-border bg-card p-3 text-fg shadow-e3">
        {(close) => (
          <div className="space-y-2">
            <h2 className="px-1 text-base font-semibold">{t('nav.notifications')}</h2>
            <Panel compact onLeave={close} unread={unread} />
          </div>
        )}
      </Popover>
    );
  }
  return (
    <>
      <BellIcon unread={unread} onClick={() => setOpen(true)} />
      <Modal variant="sheet" open={open} onClose={() => setOpen(false)} title={t('nav.notifications')}>
        {open && <Panel onLeave={() => setOpen(false)} unread={unread} />}
      </Modal>
    </>
  );
}
