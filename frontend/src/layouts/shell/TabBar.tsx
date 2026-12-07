import { clsx } from 'clsx';
import { Home, LayoutGrid, MessageSquare, Plus, User } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useHere } from '@/components/guest';
import { num } from '@/i18n';
import { useUnreadMessages } from '@/lib/realtime';
import { withNext } from '@/lib/safeNext';
import { useAuth } from '@/store/auth';
import { CategorySheet } from './CategorySheet';

const SLOTS = 5;

/** Phones and tablets: Home · Categories · Sell · Messages · Account at the thumb, above the home indicator.
 *  Guests asking for Sell, Messages or Account are sent to log in and come back here. */
export function TabBar() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const here = useHere();
  const { pathname } = useLocation();
  const unread = useUnreadMessages();
  const [cats, setCats] = useState(false);
  const gate = (to: string) => (me ? to : withNext('/login', here));
  const active = cats ? 1 : pathname === '/' ? 0 : pathname.startsWith('/app/sell') ? 2 : pathname.startsWith('/app/messages') ? 3 : pathname.startsWith('/app') ? 4 : -1;
  const item = 'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium';
  const tone = (i: number) => (i === active ? 'text-primary' : 'text-muted-fg');
  const label = (i: number, text: string, extra?: ReactNode) => <><span className={clsx('leading-none', tone(i))}>{text}</span>{extra}</>;

  return (
    <>
      <nav aria-label={t('nav.quick')} className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
        <div className="relative mx-auto flex max-w-lg">
          {active >= 0 && (
            <span aria-hidden className="absolute top-0 h-0.5 rounded-b bg-primary transition-transform duration-standard ease-standard"
              style={{ width: `${100 / SLOTS}%`, transform: `translateX(${active * 100}%) scaleX(0.5)` }} />
          )}
          <Link to="/" className={item} aria-current={active === 0 ? 'page' : undefined}><Home className={clsx('h-5 w-5', tone(0))} aria-hidden />{label(0, t('nav.home'))}</Link>
          <button type="button" className={item} onClick={() => setCats(true)} aria-haspopup="dialog" data-tour="categories"><LayoutGrid className={clsx('h-5 w-5', tone(1))} aria-hidden />{label(1, t('megaMenu.title'))}</button>
          <Link to={gate('/app/sell')} className={item} aria-current={active === 2 ? 'page' : undefined}>
            <span className="grid h-8 w-11 place-items-center rounded-ui-md bg-primary text-primary-fg"><Plus className="h-5 w-5" aria-hidden /></span>{label(2, t('nav.sell'))}
          </Link>
          <Link to={gate('/app/messages')} className={item} aria-current={active === 3 ? 'page' : undefined} data-tour="messages">
            <MessageSquare className={clsx('h-5 w-5', tone(3))} aria-hidden />{label(3, t('nav.messages'))}
            {unread > 0 && <><span className="absolute right-[calc(50%-1.25rem)] top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-fg" aria-hidden>{num(unread)}</span><span className="sr-only">({num(unread)})</span></>}
          </Link>
          <Link to={gate('/app')} className={item} aria-current={active === 4 ? 'page' : undefined}><User className={clsx('h-5 w-5', tone(4))} aria-hidden />{label(4, t('nav.accountShort'))}</Link>
        </div>
      </nav>
      <CategorySheet open={cats} onClose={() => setCats(false)} />
    </>
  );
}
