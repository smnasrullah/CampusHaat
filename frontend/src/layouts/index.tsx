import { clsx } from 'clsx';
import { BadgeCheck, Home, LayoutDashboard, Package, Search, ShieldCheck, Store, Truck, Wallet, Wrench } from 'lucide-react';
import { Suspense, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { AuthPanelArt } from '@/components/art';
import { AppFooter } from '@/components/AppFooter';
import { GuestBanner } from '@/components/guest';
import { Footer } from './shell/Footer';
import { DESKTOP, Header } from './shell/Header';
import { useIsWide } from '@/lib/useIsWide';
import { TabBar } from './shell/TabBar';
import { LangToggle, Logo, ThemeToggle } from '@/components/shared';
import { PageTransition } from '@/components/fx/Motion';
import { VerifyEmailBanner } from '@/components/VerifyEmailBanner';
import { HOME, useAuth, type RoleName } from '@/store/auth';
import { ConsoleShell } from './console/ConsoleShell';
import { Crumbs } from './console/Crumbs';
import { flat, USER_ACTIONS, USER_NAV } from './console/nav';
import { openPalette, PaletteHost } from './console/PaletteHost';
import { num } from '@/i18n';
import { useUserDashboard } from '@/lib/dashboards';
import { useUnreadMessages } from '@/lib/realtime';
import { PageFallback, SkipLink, useRoleSkin, useRouteFocus } from './console/parts';

export { useRoleSkin };


// =========================================================== public / user

export function PublicLayout() {
  const loc = useLocation();
  const desktop = useIsWide(DESKTOP);
  const main = useRef<HTMLElement>(null);
  useRoleSkin('user');
  useRouteFocus(main);
  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink />
      <Header />
      <GuestBanner />
      <VerifyEmailBanner />
      {/* at least one screen tall: the footer starts below the fold, so short results never pull it up into view (layout shift) */}
      <main id="main" ref={main} tabIndex={-1} className="mx-auto min-h-[calc(100dvh-var(--header-h))] w-full max-w-7xl flex-1 px-4 py-6 outline-none sm:py-8">
        <Suspense fallback={<PageFallback />}><PageTransition key={loc.pathname}><Outlet /></PageTransition></Suspense>
      </main>
      <Footer />
      {!desktop && <TabBar />}
    </div>
  );
}

/** A student / teacher account's pages, with a menu beside them (a tab bar on phones). The other account types reach only the
 *  shared ones (messages, profile, settings, wallet) from here: their own pages are in their console. */
export function UserArea() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const type = useAuth((s) => s.me?.account_type ?? 'user');
  const isUser = type === 'user';
  const unread = useUnreadMessages();
  const summary = useUserDashboard({ enabled: isUser });
  const c = summary.data?.counts;
  const counts: Record<string, number> = { orders: (c?.to_accept ?? 0) + (c?.to_pay ?? 0) + (c?.to_choose_courier ?? 0), messages: unread };
  const shared = ['/app/messages', '/app/profile', '/app/settings/notifications', '/app/settings/sessions', '/app/wallet'];
  const items = flat(USER_NAV).filter((i) => isUser || shared.includes(i.to));
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = bar.current, on = el?.querySelector<HTMLElement>('[aria-current=page]');
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [pathname, t]);
  const tabs = (
    <nav ref={bar} aria-label={t('nav.account')} className={clsx('scroll-fade relative mb-6 flex gap-1 overflow-x-auto border-b border-border pb-2 pr-8', isUser && 'lg:hidden')}>
      {!isUser && (
        <NavLink to={HOME[type]} className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-muted">
          <LayoutDashboard className="h-4 w-4" aria-hidden />{t(`nav.console_${type}`)}
        </NavLink>
      )}
      {items.map((i) => (
        <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => clsx('flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium', isActive ? 'bg-primary text-primary-fg' : 'hover:bg-muted')}>
          <i.icon className="h-4 w-4" aria-hidden />{t(i.label)}<UserBadge n={i.badge ? counts[i.badge] ?? 0 : 0} />
        </NavLink>
      ))}
    </nav>
  );
  if (!isUser) return <>{tabs}<Suspense fallback={<PageFallback />}><Outlet /></Suspense></>;
  return (
    <div className="lg:grid lg:grid-cols-[14.5rem_minmax(0,1fr)] lg:gap-8">
      <aside className="hidden lg:block">
        <nav aria-label={t('nav.account')} className="sticky top-[calc(var(--header-h)+1rem)] space-y-3">
          <button type="button" onClick={openPalette} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" className="flex h-10 w-full items-center gap-2 rounded-ui-md border border-field-border bg-card px-3 text-sm text-muted-fg hover:text-fg">
            <Search className="h-4 w-4" aria-hidden /><span className="truncate">{t('palette.placeholder')}</span><kbd className="ml-auto rounded border border-border px-1.5 text-[11px]" aria-hidden>Ctrl K</kbd>
          </button>
          {USER_NAV.map((g, gi) => (
            <div key={g.title ?? gi}>
              {g.title && <p className="px-3 pb-1 text-xs font-semibold text-muted-fg">{t(g.title)}</p>}
              <ul className="space-y-0.5">
                {g.items.map((i) => (
                  <li key={i.to}>
                    <NavLink to={i.to} end={i.end} className={({ isActive }) => clsx('flex min-h-10 items-center gap-3 rounded-ui-md px-3 text-sm font-medium', isActive ? 'bg-primary text-primary-fg' : 'hover:bg-muted')}>
                      <i.icon className="h-[18px] w-[18px] shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate">{t(i.label)}</span><UserBadge n={i.badge ? counts[i.badge] ?? 0 : 0} />
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        {tabs}
        <div className="max-lg:hidden"><Crumbs role="user" title={t('nav.account')} groups={USER_NAV} /></div>
        <Suspense fallback={<PageFallback />}><Outlet /></Suspense>
      </div>
      <PaletteHost groups={USER_NAV} actions={USER_ACTIONS} />
    </div>
  );
}

function UserBadge({ n }: { n: number }) {
  const { t } = useTranslation();
  if (n <= 0) return null;
  return <span className="grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold tabular-nums text-danger-fg"><span aria-hidden>{num(n)}</span><span className="sr-only">{t('nav.waiting', { n: num(n) })}</span></span>;
}

// ======================================================= console workspaces
export const DeliveryLayout = () => { const { t } = useTranslation(); return <ConsoleShell role="delivery" title={t('delivery.console')} />; };
export const ShopLayout = () => { const { t } = useTranslation(); return <ConsoleShell role="shop" title={t('shop.console')} />; };
export const AdminLayout = () => { const { t } = useTranslation(); return <ConsoleShell role="admin" title={t('admin.console')} />; };

// ============================================================ auth layout
/** The account type an auth page is about, from its path (/delivery/login, /shop/register, ?type=shop ...). */
function authType(pathname: string, search: string): RoleName {
  const fromPath = (['delivery', 'shop', 'admin'] as const).find((k) => pathname.startsWith(`/${k}/`));
  const fromQuery = new URLSearchParams(search).get('type');
  return fromPath ?? (fromQuery === 'delivery' || fromQuery === 'shop' || fromQuery === 'admin' ? fromQuery : 'user');
}
const AUTH_POINTS: Record<RoleName, { icon: typeof Home; key: string }[]> = {
  user: [{ icon: ShieldCheck, key: 'home.how1d' }, { icon: Search, key: 'home.how2d' }, { icon: Wrench, key: 'home.how3d' }],
  delivery: [{ icon: Truck, key: 'join.delivery.point1' }, { icon: BadgeCheck, key: 'join.delivery.point2' }, { icon: Wallet, key: 'join.delivery.point3' }],
  shop: [{ icon: Store, key: 'join.shop.point1' }, { icon: BadgeCheck, key: 'join.shop.point2' }, { icon: Package, key: 'join.shop.point3' }],
  admin: [{ icon: ShieldCheck, key: 'join.admin.point1' }],
};

export function AuthLayout() {
  const { t } = useTranslation();
  const loc = useLocation();
  const main = useRef<HTMLElement>(null);
  const type = authType(loc.pathname, loc.search);
  useRoleSkin(type);
  useRouteFocus(main);
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <SkipLink />
      <aside aria-label={t('app.name')} className="hidden bg-primary p-12 text-primary-fg lg:flex lg:flex-col lg:justify-between">
        <Logo inverse size="md" className="self-start" />
        <div className="max-w-lg space-y-8">
          <p className="text-4xl font-bold leading-snug">{t(type === 'user' ? 'home.heroTitle' : `join.${type}.hero`)}</p>
          <ul className="space-y-4 text-lg">
            {AUTH_POINTS[type].map(({ icon: Icon, key }) => <li key={key} className="flex gap-3"><Icon className="h-6 w-6 shrink-0" aria-hidden />{t(key)}</li>)}
          </ul>
        </div>
        <div className="space-y-4">
          <AuthPanelArt className="w-full max-w-sm text-primary-fg" />
          <p className="text-sm">{t('app.tagline')}</p>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col p-4 sm:p-6">
        <header className="flex items-center gap-1">
          <div className="lg:hidden"><Logo /></div>
          <div className="ml-auto flex items-center gap-1"><LangToggle /><ThemeToggle /></div>
        </header>
        <main id="main" ref={main} tabIndex={-1} className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-8 outline-none">
          <Suspense fallback={<PageFallback />}><PageTransition key={loc.pathname}><Outlet /></PageTransition></Suspense>
        </main>
        <AppFooter compact />
      </div>
    </div>
  );
}
