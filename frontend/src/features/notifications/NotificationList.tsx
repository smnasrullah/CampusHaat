/**
 * The notification list (the bell's panel and the full page): All / Unread, grouped by day, newest first, more pages
 * as you scroll (and a button for it), each item opens what it is about (marked read at once), with its own menu
 * (mark read, delete). Mark all read, clear all (asks first). Loading, empty, error and offline states.
 */
import { clsx } from 'clsx';
import { CheckCheck, MoreVertical, Trash2 } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button, EmptyState, ErrorState, Loading, Popover } from '@/components/ui';
import { num } from '@/i18n';
import { useInView } from '@/lib/useInView';
import { dayLabel, listTime } from '@/features/messenger/fmt';
import { dayKey } from '@/features/messenger/util';
import { useNoticeActions, useNotices, useOpenNotice, type Notice } from './api';
import { RecoveryNotice } from './RecoveryNotice';
import { useNoticeText } from './text';

export function NotificationList({ compact = false, onLeave, unreadCount }: { compact?: boolean; onLeave?: () => void; unreadCount: number }) {
  const { t } = useTranslation();
  const [unread, setUnread] = useState(false);
  const list = useNotices(unread);
  const { readAll, clear } = useNoticeActions();
  const [asking, setAsking] = useState(false);
  const rows = useMemo(() => list.data?.pages.flat() ?? [], [list.data]);
  const more = useInView<HTMLLIElement>('200px');
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => { if (more.live && hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [more.live, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const filter = (on: boolean, label: string) => (
    <button type="button" aria-pressed={unread === on} onClick={() => setUnread(on)}
      className={clsx('min-h-9 rounded-full px-3 text-sm font-medium', unread === on ? 'bg-primary text-primary-fg' : 'text-muted-fg hover:bg-muted hover:text-fg')}>{label}</button>
  );

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('notice.filter')}>
        {filter(false, t('notice.tabAll'))}
        {filter(true, unreadCount > 0 ? `${t('notice.tabUnread')} (${num(unreadCount)})` : t('notice.tabUnread'))}
        <span className="ml-auto flex items-center gap-1">
          {unreadCount > 0 && <Button size="sm" variant="ghost" loading={readAll.isPending} onClick={() => readAll.mutate()}><CheckCheck className="h-4 w-4" aria-hidden />{t('notice.readAll')}</Button>}
          {rows.length > 0 && !unread && <Button size="sm" variant="ghost" onClick={() => setAsking(true)}><Trash2 className="h-4 w-4" aria-hidden />{t('notice.clear')}</Button>}
        </span>
      </div>
      {asking && (
        <div role="group" aria-label={t('notice.clearAsk')} className="space-y-2 rounded-ui-md border border-border bg-muted/50 p-3 text-sm">
          <p>{t('notice.clearAsk')}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="danger" loading={clear.isPending} onClick={() => clear.mutate(undefined, { onSettled: () => setAsking(false) })}>{t('notice.clearYes')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>{t('notice.clearNo')}</Button>
          </div>
        </div>
      )}

      <div className={clsx(compact && 'max-h-[min(28rem,60dvh)] overflow-y-auto overscroll-contain')}>
        {list.data === undefined ? (list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} retrying={list.isFetching} compact /> : <Loading className="h-24" />)
          : rows.length === 0 ? (unread ? <p className="px-2 py-8 text-center text-sm text-muted-fg">{t('notice.emptyUnread')}</p> : <EmptyState title={t('notice.empty')} hint={t('notice.emptyHint')} />)
            : (
              <ul aria-label={t('nav.notifications')}>
                {rows.map((n, i) => (
                  <Fragment key={n.id}>
                    {(i === 0 || dayKey(rows[i - 1].created_at) !== dayKey(n.created_at)) && (
                      <li className="sticky top-0 z-[1] bg-card/95 px-2 pb-1 pt-3 backdrop-blur"><h2 className="text-xs font-semibold text-muted-fg">{dayLabel(n.created_at, t)}</h2></li>
                    )}
                    <li className="border-b border-border last:border-b-0"><NoticeRow n={n} onLeave={onLeave} /></li>
                  </Fragment>
                ))}
                {hasNextPage && (
                  <li ref={more.ref} className="py-2 text-center">
                    <Button size="sm" variant="ghost" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>{t('notice.older')}</Button>
                  </li>
                )}
                {list.isFetchNextPageError && <li><ErrorState error={list.error} onRetry={() => void fetchNextPage()} compact /></li>}
              </ul>
            )}
      </div>
    </div>
  );
}

function NoticeRow({ n, onLeave }: { n: Notice; onLeave?: () => void }) {
  const { t } = useTranslation();
  const text = useNoticeText();
  const open = useOpenNotice(onLeave);
  const { read, remove } = useNoticeActions();
  if (n.type === 'recovery_approved') return <RecoveryNotice n={n} text={text(n)} onLeave={onLeave} onRead={() => !n.read && read.mutate(n)} />;
  return (
    <div className={clsx('group flex items-start gap-1 rounded-lg', !n.read && 'bg-primary/5')}>
      <button type="button" onClick={() => void open(n)} className="flex min-h-14 min-w-0 flex-1 gap-2 rounded-lg px-2 py-3 text-left text-sm hover:bg-muted">
        <span className={clsx('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-primary')} aria-hidden />
        <span className={clsx('min-w-0 flex-1 break-words', !n.read && 'font-semibold')}>
          {!n.read && <span className="sr-only">{t('notice.new')}: </span>}{text(n)}
          <time dateTime={n.created_at} className="block text-xs font-normal text-muted-fg">{listTime(n.created_at)}</time>
        </span>
      </button>
      <Popover label={t('notice.actions')} trigger={<button type="button" className="icon-btn mt-1.5 shrink-0"><MoreVertical className="h-4 w-4" aria-hidden /><span className="sr-only">{t('notice.actions')}</span></button>}>
        {(close) => (
          <div className="flex flex-col">
            {!n.read && <button type="button" className="flex min-h-10 items-center gap-2 rounded-ui-sm px-3 text-sm hover:bg-muted" onClick={() => { close(); read.mutate(n); }}><CheckCheck className="h-4 w-4" aria-hidden />{t('notice.markRead')}</button>}
            <button type="button" className="flex min-h-10 items-center gap-2 rounded-ui-sm px-3 text-sm text-danger hover:bg-muted" onClick={() => { close(); remove.mutate(n); }}><Trash2 className="h-4 w-4" aria-hidden />{t('notice.delete')}</button>
          </div>
        )}
      </Popover>
    </div>
  );
}

/** Links under the list: the full page and the settings. */
export function NoticeLinks({ onLeave, full = true }: { onLeave?: () => void; full?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-2 text-sm">
      {full && <Link to="/app/notifications" onClick={onLeave} className="link py-1">{t('notice.seeAll')}</Link>}
      <Link to="/app/settings/notifications" onClick={onLeave} className="link py-1">{t('nav.notificationSettings')}</Link>
    </div>
  );
}
