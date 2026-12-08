/** /app/notifications: every notification, with the filters and actions of the bell's panel, on a full page. And
 *  /app/notifications/gone: where a notification lands when what it was about is gone or no longer the reader's. */
import { useTranslation } from 'react-i18next';
import { NotFoundArt } from '@/components/art';
import { LinkButton, PageHeader } from '@/components/ui';
import { NoticeLinks, NotificationList } from '@/features/notifications/NotificationList';
import { usePageMeta } from '@/lib/meta';
import { useUnreadNotifications } from '@/lib/realtime';
import { HOME, useAuth } from '@/store/auth';

export function NotificationsPage() {
  const { t } = useTranslation();
  const unread = useUnreadNotifications();
  usePageMeta({ title: t('nav.notifications'), noindex: true });
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={t('nav.notifications')} sub={t('notice.pageSub')} />
      <div className="card p-3 sm:p-4"><NotificationList unreadCount={unread} /></div>
      <NoticeLinks full={false} />
    </div>
  );
}

export function NoticeGonePage() {
  const { t } = useTranslation();
  const type = useAuth((s) => s.me?.account_type ?? 'user');
  usePageMeta({ title: t('notice.goneTitle'), noindex: true });
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-12 text-center">
      <NotFoundArt />
      <h1 className="text-2xl font-bold">{t('notice.goneTitle')}</h1>
      <p className="text-muted-fg">{t('notice.goneHint')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <LinkButton to="/app/notifications">{t('notice.seeAll')}</LinkButton>
        <LinkButton to={HOME[type]} variant="secondary">{t('notice.goneHome')}</LinkButton>
      </div>
    </div>
  );
}
