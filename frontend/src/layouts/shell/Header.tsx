import { clsx } from 'clsx';
import { Compass, Heart, PlusCircle, ShoppingCart } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { Logo } from '@/components/brand/Logo';
import { useHere } from '@/components/guest';
import { NotificationBell } from '@/components/NotificationBell';
import { LangToggle, ThemeToggle } from '@/components/shared';
import { IconButton, LinkButton } from '@/components/ui';
import { useCart } from '@/lib/saved';
import { startTour } from '@/lib/tour';
import { withNext } from '@/lib/safeNext';
import { useIsWide } from '@/lib/useIsWide';
import { isMember, useAuth } from '@/store/auth';
import { AccountMenu, AccountTypeBadge } from './account';
import { MegaMenu } from './MegaMenu';
import { MiniCart } from './MiniCart';
import { SearchBar } from './SearchBar';

/** From here the header has its desktop layout (Tailwind `lg`); the university scope joins the search at `xl`. */
export const DESKTOP = '(min-width: 1024px)';
const WIDE = '(min-width: 1280px)';
/** Past this many pixels the header lifts off the page (shadow and a little blur). */
const LIFT_AT = 8;

function useScrolled() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const check = () => setScrolled(scrollY > LIFT_AT);
    check();
    addEventListener('scroll', check, { passive: true });
    return () => removeEventListener('scroll', check);
  }, []);
  return scrolled;
}

function CartButton() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const here = useHere();
  const [open, setOpen] = useState(false);
  const count = useCart().data?.length ?? 0;
  if (!me) return <IconButton label={t('nav.cart')} icon={ShoppingCart} to={withNext('/login', here)} />;
  if (!isMember(me)) return null; // only a student / teacher account buys
  return (
    <>
      <IconButton label={t('nav.cart')} icon={ShoppingCart} badge={count} onClick={() => setOpen(true)} aria-haspopup="dialog" />
      <MiniCart open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * The public header. Its first row (logo, search, tools) stays at the top; the second row (categories and links)
 * scrolls away with the page, so the header gets shorter without anything being resized. On phones the search sits on
 * its own row and the tab bar at the bottom holds the rest.
 */
export function Header() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const here = useHere();
  const scrolled = useScrolled();
  // rendered by screen size, not hidden with CSS: a phone should not build the desktop search, its university picker
  // and the category row (measured: that work showed up as blocking time in Lighthouse's phone run)
  const desktop = useIsWide(DESKTOP);
  const wide = useIsWide(WIDE);
  const link = ({ isActive }: { isActive: boolean }) => clsx('flex min-h-11 items-center rounded-ui-sm px-3 text-sm font-medium hover:bg-muted', isActive && 'text-primary');
  return (
    <>
      <header className={clsx('sticky top-0 z-40 border-b transition-[background-color,box-shadow,border-color] duration-quick',
        scrolled ? 'border-transparent bg-bg/85 shadow-e2 backdrop-blur-md' : 'border-border bg-bg')}>
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-3 sm:gap-4 sm:px-4">
          <Logo className="max-[419px]:[&>span]:sr-only" />
          {desktop && <div data-tour="search" className="min-w-0 flex-1"><SearchBar variant="header" withUniversity={wide} className="w-full" /></div>}
          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            <LangToggle />
            <IconButton label={t('tour.start')} icon={Compass} onClick={startTour} className="max-sm:hidden" />
            <span data-tour="theme" className="inline-flex max-sm:hidden"><ThemeToggle /></span>
            {(!me || isMember(me)) && <IconButton label={t('nav.wishlist')} icon={Heart} to={me ? '/app/wishlist' : withNext('/login', here)} className="max-sm:hidden" />}
            <span data-tour="cart" className="inline-flex"><CartButton /></span>
            {me && <NotificationBell />}
            {/* members reach their pages from the tab bar on phones; guests keep Log in at hand */}
            {me && <AccountTypeBadge className="max-md:hidden" />}
            {(desktop || !me) && <span data-tour="messages" className="inline-flex"><AccountMenu /></span>}
          </div>
        </div>
        {!desktop && <div className="px-3 pb-2" data-tour="search"><SearchBar variant="mobile" /></div>}
      </header>
      {desktop && (
      <nav aria-label={t('nav.main')} className="border-b border-border bg-bg">
        <div className="mx-auto flex h-12 max-w-7xl items-center gap-1 px-4">
          <span data-tour="categories" className="inline-flex"><MegaMenu /></span>
          <NavLink to="/browse" className={link}>{t('nav.browse')}</NavLink>
          <NavLink to="/jobs" className={link}>{t('nav.jobs')}</NavLink>
          <NavLink to="/universities" className={link}>{t('nav.universities')}</NavLink>
          {(!me || me.account_type === 'user' || me.account_type === 'shop') && (
            <LinkButton to={!me ? withNext('/login', here) : me.account_type === 'shop' ? '/shop/sell' : '/app/sell'} size="sm" variant="secondary" className="ml-auto">
              <PlusCircle className="h-4 w-4" aria-hidden />{t('nav.sell')}
            </LinkButton>
          )}
        </div>
      </nav>
      )}
    </>
  );
}
