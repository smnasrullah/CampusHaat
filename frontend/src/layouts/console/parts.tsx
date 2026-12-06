/** Small pieces every layout shares: the role skin, focus after moving page, the skip link, the messages link. */
import { clsx } from 'clsx';
import { MessageSquare, type Home } from 'lucide-react';
import { useEffect, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { COUNT } from '@/components/NotificationBell';
import { Loading } from '@/components/ui';
import { num } from '@/i18n';
import { useUnreadMessages } from '@/lib/realtime';
import type { RoleName } from '@/store/auth';

/** Each role has its own skin (see index.css [data-role]). */
export function useRoleSkin(role: RoleName) {
  useEffect(() => {
    document.documentElement.dataset.role = role;
    return () => {
      document.documentElement.dataset.role = 'user';
    };
  }, [role]);
}

/** After moving to another page: start at the top, with the keyboard and screen reader at its content. */
export function useRouteFocus(main: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  const last = useRef(pathname);
  useEffect(() => {
    if (last.current === pathname) return; // first load: leave focus alone
    last.current = pathname;
    scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname, main]);
}

export function SkipLink() {
  const { t } = useTranslation();
  return <a href="#main" className="sr-only z-[60] rounded-lg bg-primary px-4 py-3 font-medium text-primary-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-3">{t('common.skipToContent')}</a>;
}

export function CountLink({ to, label, count, icon: Icon, className }: { to: string; label: string; count: number; icon: typeof Home; className?: string }) {
  return (
    <Link to={to} className={clsx('icon-btn', className)}>
      {/* the name is real text: an aria-label would not match the number shown on the badge */}
      <span className="sr-only">{count > 0 ? `${label} (${num(count)})` : label}</span>
      <Icon className="h-[18px] w-[18px]" aria-hidden />
      {count > 0 && <span className={clsx('absolute right-1 top-1', COUNT)} aria-hidden>{num(count)}</span>}
    </Link>
  );
}

export function MessagesLink({ className }: { className?: string }) {
  const { t } = useTranslation();
  return <CountLink to="/app/messages" label={t('nav.messages')} icon={MessageSquare} count={useUnreadMessages()} className={className} />;
}

export const PageFallback = () => <div className="py-4"><Loading className="h-24" /></div>;
