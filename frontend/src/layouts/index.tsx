import { clsx } from 'clsx';
import {
  BadgeCheck, BellRing, Briefcase, Mail, ClipboardList, CreditCard, FileClock, Flag, Heart, Home, KeyRound, LayoutDashboard, LogOut, MessageSquare, MoreHorizontal, Package, PlusCircle, ScrollText, Search, ShieldCheck, ShoppingCart, Store, Truck, UserCog, Users, Wallet, Wrench, Gavel, GraduationCap, Handshake, Menu, Scale, Undo2, LifeBuoy,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { AppFooter } from '@/components/AppFooter';
import { COUNT, NotificationBell } from '@/components/NotificationBell';
import { GuestBanner, useHere } from '@/components/guest';
import { AccountTypeBadge, doLogout } from './shell/account';
import { Footer } from './shell/Footer';
import { DESKTOP, Header } from './shell/Header';
import { useIsWide } from '@/lib/useIsWide';
import { TabBar } from './shell/TabBar';
import { LangToggle, Logo, ThemeToggle } from '@/components/shared';
import { PageTransition } from '@/components/fx/Motion';
import { VerifyEmailBanner } from '@/components/VerifyEmailBanner';
import { Loading, Modal } from '@/components/ui';
import { num } from '@/i18n';
import { useUnreadMessages } from '@/lib/realtime';
import { HOME, useAuth, type RoleName } from '@/store/auth';

const AdminShortcuts = lazy(() => import('@/pages/admin/AdminShortcuts'));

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
function useRouteFocus(main: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  const last = useRef(pathname);
  useEffect(() => {
    if (last.current === pathname) return; // first load: leave focus alone
    last.current = pathname;
    scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname, main]);
}

function SkipLink() {
  const { t } = useTranslation();
  return <a href="#main" className="sr-only z-[60] rounded-lg bg-primary px-4 py-3 font-medium text-primary-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-3">{t('common.skipToContent')}</a>;
}

function CountLink({ to, label, count, icon: Icon, className }: { to: string; label: string; count: number; icon: typeof Home; className?: string }) {
  return (
    <Link to={to} className={clsx('icon-btn', className)}>
      {/* the name is real text: an aria-label would not match the number shown on the badge */}
      <span className="sr-only">{count > 0 ? `${label} (${num(count)})` : label}</span>
      <Icon className="h-[18px] w-[18px]" aria-hidden />
      {count > 0 && <span className={clsx('absolute right-1 top-1', COUNT)} aria-hidden>{num(count)}</span>}
    </Link>
  );
}

function MessagesLink({ className }: { className?: string }) {
  const { t } = useTranslation();
  return <CountLink to="/app/messages" label={t('nav.messages')} icon={MessageSquare} count={useUnreadMessages()} className={className} />;
}

const PageFallback = () => <div className="py-4"><Loading className="h-24" /></div>;

// =========================================================== public / user
const menuLink = ({ isActive }: { isActive: boolean }) => clsx('flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted', isActive && 'bg-primary/12 text-primary');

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

interface NavItem { to: string; label: string; icon: typeof Home; end?: boolean }
type T = (key: string) => string;

/** A student / teacher account's pages. The other account types reach only the shared ones (messages, profile,
 * settings, wallet) from here: their own pages are in their console. */
const userItems = (t: T): NavItem[] => [
  { to: '/app', label: t('nav.dashboard'), icon: LayoutDashboard, end: true },
  { to: '/app/orders', label: t('nav.orders'), icon: Package },
  { to: '/app/cart', label: t('nav.cart'), icon: ShoppingCart },
  { to: '/app/wishlist', label: t('nav.wishlist'), icon: Heart },
  { to: '/app/sell', label: t('nav.sell'), icon: PlusCircle },
  { to: '/app/messages', label: t('nav.messages'), icon: MessageSquare },
  { to: '/app/wallet', label: t('nav.wallet'), icon: Wallet },
  { to: '/app/posts', label: t('nav.myPosts'), icon: Briefcase },
  { to: '/app/contracts', label: t('nav.contracts'), icon: Handshake },
  { to: '/app/profile', label: t('nav.profile'), icon: UserCog },
  { to: '/app/settings/notifications', label: t('nav.notificationSettings'), icon: BellRing },
  { to: '/app/settings/sessions', label: t('nav.security'), icon: ShieldCheck },
];

/** The tab bar of the signed-in user's own pages; the current tab is kept in view. */
export function UserArea() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const type = useAuth((s) => s.me?.account_type ?? 'user');
  const shared = ['/app/messages', '/app/profile', '/app/settings/notifications', '/app/settings/sessions', '/app/wallet'];
  const items = userItems(t).filter((i) => type === 'user' || shared.includes(i.to));
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = bar.current, on = el?.querySelector<HTMLElement>('[aria-current=page]');
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [pathname, t]);
  return (
    <>
      <nav ref={bar} aria-label={t('nav.account')} className="scroll-fade relative mb-6 flex gap-1 overflow-x-auto border-b border-border pb-2 pr-8">
        {type !== 'user' && (
          <NavLink to={HOME[type]} className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-muted">
            <LayoutDashboard className="h-4 w-4" aria-hidden />{t(`nav.console_${type}`)}
          </NavLink>
        )}
        {items.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => clsx('flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium', isActive ? 'bg-primary text-primary-fg' : 'hover:bg-muted')}>
            <i.icon className="h-4 w-4" aria-hidden />{i.label}
          </NavLink>
        ))}
      </nav>
      <Suspense fallback={<PageFallback />}><Outlet /></Suspense>
    </>
  );
}

// ======================================================= sidebar workspaces
function Sidebar({ role, items, title }: { role: RoleName; items: NavItem[]; title: string }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  useRoleSkin(role);
  const loc = useLocation();
  const main = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [loc.pathname]);
  useRouteFocus(main);
  // five slots in the bottom bar: if there are more pages, the last slot opens all of them
  const bar = items.length > 5 ? items.slice(0, 4) : items;
  const big = role === 'delivery';
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <SkipLink />
      <aside className="sticky top-0 hidden h-screen border-r border-border bg-card lg:flex lg:flex-col">
        <div className="flex h-16 shrink-0 items-center border-b border-border px-5"><Logo to={HOME[role]} /></div>
        <p className="px-5 pb-2 pt-4 text-sm font-semibold text-muted-fg">{title}</p>
        <nav aria-label={title} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pb-3">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => clsx('flex items-center gap-3 rounded-lg px-3 text-sm font-medium', role === 'admin' ? 'py-1.5' : 'min-h-11', isActive ? 'bg-primary text-primary-fg' : 'hover:bg-muted')}>
              <i.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />{i.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-border p-4 text-sm">
          <p className="truncate font-medium">{me?.full_name}</p>
          <AccountTypeBadge className="mt-1" />
          <Link to="/" className="mt-2 flex min-h-9 items-center gap-2 text-xs text-muted-fg hover:text-fg"><Home className="h-3.5 w-3.5" aria-hidden />{t('nav.home')}</Link>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-1 border-b border-border bg-bg px-3 sm:px-4">
          <div className="lg:hidden"><Logo to={HOME[role]} /></div>
          <div className="ml-auto flex min-w-0 items-center gap-0.5 sm:gap-1.5">
            <LangToggle />
            <ThemeToggle className="max-sm:hidden" />
            <MessagesLink className="max-sm:hidden" />
            <NotificationBell />
            <AccountTypeBadge className="max-lg:hidden" />
            <button type="button" className="icon-btn max-lg:hidden" onClick={doLogout} aria-label={t('nav.logout')}><LogOut className="h-[18px] w-[18px]" aria-hidden /></button>
            <button type="button" className="icon-btn lg:hidden" onClick={() => setMore(true)} aria-label={t('nav.menu')} aria-haspopup="dialog"><Menu className="h-5 w-5" aria-hidden /></button>
          </div>
        </header>
        <VerifyEmailBanner />
        <main id="main" ref={main} tabIndex={-1} className="min-w-0 flex-1 px-4 py-5 pb-6 outline-none lg:px-6 lg:pb-10">
          <Suspense fallback={<PageFallback />}><PageTransition key={loc.pathname}><Outlet /></PageTransition></Suspense>
        </main>
        <AppFooter compact clearBar className={role === 'admin' ? 'lg:pr-40' : undefined} />
        {/* thumb-friendly bottom bar on phones: couriers live on their phones */}
        <nav aria-label={t('nav.quick')} className="fixed inset-x-0 bottom-0 z-40 grid border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden" style={{ gridTemplateColumns: `repeat(${bar.length + (items.length > bar.length ? 1 : 0)}, minmax(0, 1fr))` }}>
          {bar.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => clsx('flex flex-col items-center justify-center gap-1 border-t-2 px-1 text-center text-xs font-medium leading-tight', big ? 'min-h-[4.5rem]' : 'min-h-16', isActive ? 'border-primary bg-primary/12 text-primary' : 'border-transparent text-muted-fg')}>
              <i.icon className={big ? 'h-7 w-7' : 'h-5 w-5'} aria-hidden /><span className="line-clamp-2">{i.label}</span>
            </NavLink>
          ))}
          {items.length > bar.length && (
            <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog" className="flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-fg">
              <MoreHorizontal className="h-5 w-5" aria-hidden />{t('nav.more')}
            </button>
          )}
        </nav>
      </div>
      <Modal variant="sheet" open={more} onClose={() => setMore(false)} title={title}>
        <nav aria-label={t('nav.menu')} className="space-y-1">
          {items.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={menuLink}><i.icon className="h-5 w-5" aria-hidden />{i.label}</NavLink>)}
          <NavLink to="/app/messages" className={menuLink}><MessageSquare className="h-5 w-5" aria-hidden />{t('nav.messages')}</NavLink>
          <NavLink to="/" end className={menuLink}><Home className="h-5 w-5" aria-hidden />{t('nav.home')}</NavLink>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3"><AccountTypeBadge /><ThemeToggle /></div>
          <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted" onClick={doLogout}><LogOut className="h-5 w-5" aria-hidden />{t('nav.logout')}</button>
        </nav>
      </Modal>
      {role === 'admin' && <Suspense fallback={null}><AdminShortcuts /></Suspense>}
    </div>
  );
}

export function DeliveryLayout() {
  const { t } = useTranslation();
  return <Sidebar role="delivery" title={t('delivery.console')} items={[
    { to: '/delivery', label: t('nav.dashboard'), icon: LayoutDashboard, end: true },
    { to: '/delivery/requests', label: t('nav.requests'), icon: Truck },
    { to: '/delivery/jobs', label: t('nav.myJobs'), icon: ClipboardList },
    { to: '/delivery/earnings', label: t('nav.earnings'), icon: Wallet },
    { to: '/delivery/rules', label: t('nav.rules'), icon: ScrollText },
  ]} />;
}

export function ShopLayout() {
  const { t } = useTranslation();
  return <Sidebar role="shop" title={t('shop.console')} items={[
    { to: '/shop', label: t('nav.queue'), icon: LayoutDashboard, end: true },
    { to: '/shop/orders', label: t('nav.shopOrders'), icon: Package },
    { to: '/shop/listings', label: t('nav.listings'), icon: Store },
    { to: '/shop/sell', label: t('nav.sell'), icon: PlusCircle },
  ]} />;
}

/** Order matters: the first four are in the phone's bottom bar, and AdminShortcuts uses the same paths. */
export function AdminLayout() {
  const { t } = useTranslation();
  return <Sidebar role="admin" title={t('admin.console')} items={[
    { to: '/admin', label: t('nav.dashboard'), icon: LayoutDashboard, end: true },
    { to: '/admin/kyc', label: t('nav.kyc'), icon: BadgeCheck },
    { to: '/admin/payments', label: t('nav.payments'), icon: CreditCard },
    { to: '/admin/orders', label: t('admin.orders'), icon: Package },
    { to: '/admin/applications', label: t('nav.applications'), icon: Handshake },
    { to: '/admin/recovery', label: t('nav.recovery'), icon: KeyRound },
    { to: '/admin/email-claims', label: t('nav.emailClaims'), icon: Mail },
    { to: '/admin/payouts', label: t('nav.payouts'), icon: Wallet },
    { to: '/admin/refunds', label: t('nav.refunds'), icon: Undo2 },
    { to: '/admin/reconciliation', label: t('nav.reconciliation'), icon: Scale },
    { to: '/admin/users', label: t('nav.users'), icon: Users },
    { to: '/admin/reports', label: t('nav.reports'), icon: Flag },
    { to: '/admin/support', label: t('nav.support'), icon: LifeBuoy },
    { to: '/admin/contracts', label: t('nav.disputes'), icon: Gavel },
    { to: '/admin/rules', label: t('nav.rules'), icon: ScrollText },
    { to: '/admin/audit', label: t('nav.audit'), icon: FileClock },
    { to: '/admin/admins', label: t('admin.createAdmin'), icon: ShieldCheck },
  ]} />;
}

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
        <Link to="/" className="flex items-center gap-2 text-xl font-bold"><GraduationCap className="h-7 w-7" aria-hidden />{t('app.name')}</Link>
        <div className="max-w-lg space-y-8">
          <p className="text-4xl font-bold leading-snug">{t(type === 'user' ? 'home.heroTitle' : `join.${type}.hero`)}</p>
          <ul className="space-y-4 text-lg">
            {AUTH_POINTS[type].map(({ icon: Icon, key }) => <li key={key} className="flex gap-3"><Icon className="h-6 w-6 shrink-0" aria-hidden />{t(key)}</li>)}
          </ul>
        </div>
        <p className="text-sm">{t('app.tagline')}</p>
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
