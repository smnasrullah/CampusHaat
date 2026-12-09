/**
 * The signed-in frame of every account type (user, delivery, shop, admin), drawn from `navConfig[type]`:
 * - top bar: logo, search / command palette (Ctrl/⌘ K), the primary links, Messages, Notifications, theme, language, account;
 * - "All features" (FeatureNav): a sidebar that folds to icons on wide screens, the "More" sheet on phones;
 * - phones: a thumb-reach bottom bar of at most four pages and More.
 * No account type has its own copy of this: it only supplies its config.
 */
import { clsx } from 'clsx';
import { Home, LogOut, Menu, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { AppFooter } from '@/components/AppFooter';
import { CountBadge } from '@/components/CountBadge';
import { NotificationBell } from '@/components/NotificationBell';
import { LangToggle, Logo, ThemeToggle } from '@/components/shared';
import { PageTransition } from '@/components/fx/Motion';
import { VerifyEmailBanner } from '@/components/VerifyEmailBanner';
import { Modal } from '@/components/ui';
import { useArrivalHighlight } from '@/lib/arrivalHighlight';
import { useOutdoorSkin } from '@/lib/outdoor';
import { useAuth, type AccountType } from '@/store/auth';
import { AccountMenu, AccountTypeBadge, doLogout } from '../shell/account';
import { MessagesButton } from '@/features/messenger/MessagesButton';
import { PageFallback, SkipLink, useRoleSkin, useRouteFocus } from '../console/parts';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { openPalette, PaletteHost } from '../console/PaletteHost';
import { Crumbs } from './Crumbs';
import { FeatureNav } from './FeatureNav';
import { allItems, navConfig, primaryItems } from './navConfig';
import { useNavCounts } from './useNavCounts';

const Shortcuts = lazy(() => import('./Shortcuts'));
const IdleGuard = lazy(() => import('@/features/admin/IdleGuard'));
const CourierSync = lazy(() => import('@/pages/delivery/CourierSync'));
const ReportToAdminDialog = lazy(() => import('@/components/ReportToAdminDialog').then((m) => ({ default: m.ReportToAdminDialog })));

const KEY = 'ch-sidebar';
const readCollapsed = () => { try { return localStorage.getItem(KEY) === 'collapsed'; } catch { return false; } };

export function AppShell({ type }: { type: AccountType }) {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const loc = useLocation();
  const main = useRef<HTMLElement>(null);
  const config = navConfig[type];
  const title = t(config.title);
  const items = allItems(config);
  const counts = useNavCounts(type);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [more, setMore] = useState(false);
  const [report, setReport] = useState(false);
  useRoleSkin(type);
  useOutdoorSkin(type === 'delivery');
  useRouteFocus(main);
  useArrivalHighlight(main);
  useEffect(() => setMore(false), [loc.pathname]);
  useEffect(() => { // its one-row bar sets the height things stick under (index.css --header-h), not the public header's
    document.documentElement.dataset.shell = 'app';
    return () => { delete document.documentElement.dataset.shell; };
  }, []);
  const toggle = () => setCollapsed((v) => { try { localStorage.setItem(KEY, v ? 'open' : 'collapsed'); } catch { /* private mode */ } return !v; });

  const bar = items.filter((i) => i.bar).slice(0, 4);
  const big = type === 'delivery';
  const slots = bar.length + 1;
  const elsewhere = items.filter((i) => !bar.includes(i)).reduce((s, i) => s + (i.badge ? Math.max(0, counts[i.badge] ?? 0) : 0), 0);
  const link = ({ isActive }: { isActive: boolean }) => clsx('flex min-h-10 items-center gap-2 whitespace-nowrap rounded-ui-sm px-3 text-sm font-medium', isActive ? 'bg-primary/12 text-primary' : 'text-muted-fg hover:bg-muted hover:text-fg');

  return (
    <div data-cursor={type === 'admin' ? 'system' : undefined} className="min-h-screen lg:grid lg:grid-cols-[var(--side)_minmax(0,1fr)]" style={{ '--side': collapsed ? '4.5rem' : '16rem' } as React.CSSProperties}>
      <SkipLink />
      <aside className="sticky top-0 hidden h-screen border-r border-border bg-card lg:flex lg:flex-col">
        <div className={clsx('flex h-16 shrink-0 items-center border-b border-border', collapsed ? 'justify-center' : 'px-5')}>{collapsed ? <Logo to={config.home} compact /> : <Logo to={config.home} />}</div>
        {!collapsed && <p className="px-5 pb-2 pt-4 text-xs font-semibold uppercase tracking-wide text-muted-fg">{t('nav.allFeatures')}</p>}
        <div className={clsx('min-h-0 flex-1 overflow-y-auto px-3 pb-3', collapsed && 'pt-3')}>
          <FeatureNav type={type} config={config} counts={counts} collapsed={collapsed} label={title} onReport={() => setReport(true)} />
        </div>
        <div className={clsx('border-t border-border p-3 text-sm', collapsed && 'flex flex-col items-center gap-2')}>
          {!collapsed && <><p className="truncate px-1 font-medium">{me?.full_name}</p><AccountTypeBadge className="ml-1 mt-1" /></>}
          <Link to="/" className={clsx('mt-1 flex min-h-9 items-center gap-2 rounded-ui-sm px-1 text-xs text-muted-fg hover:text-fg', collapsed && 'justify-center')} title={t('nav.home')}><Home className="h-4 w-4" aria-hidden /><span className={collapsed ? 'sr-only' : ''}>{t('nav.home')}</span></Link>
          <button type="button" onClick={toggle} aria-pressed={collapsed} className="flex min-h-9 w-full items-center gap-2 rounded-ui-sm px-1 text-xs text-muted-fg hover:text-fg">
            {collapsed ? <PanelLeftOpen className="mx-auto h-4 w-4" aria-hidden /> : <PanelLeftClose className="h-4 w-4" aria-hidden />}
            <span className={collapsed ? 'sr-only' : ''}>{t(collapsed ? 'nav.expand' : 'nav.collapse')}</span>
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-bg/95 px-3 backdrop-blur sm:px-4">
          <div className="lg:hidden"><Logo to={config.home} compact={type !== 'user'} className="max-[429px]:[&>span]:sr-only" /></div>
          <button type="button" onClick={openPalette} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K"
            className="ml-1 flex h-10 min-w-0 shrink-0 items-center gap-2 rounded-ui-md border border-field-border bg-card px-3 text-sm text-muted-fg hover:text-fg max-lg:ml-auto max-lg:w-10 max-lg:justify-center max-lg:px-0 lg:w-56 2xl:w-72">
            <Search className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate max-lg:sr-only">{t('palette.placeholder')}</span>
            <kbd className="ml-auto rounded border border-border px-1.5 text-[11px] max-lg:hidden" aria-hidden>Ctrl K</kbd>
          </button>
          <nav aria-label={t('nav.primary')} className="hidden min-w-0 items-center gap-0.5 xl:flex">
            {primaryItems(config).map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={link}>{t(i.short ?? i.label)}<CountBadge n={i.badge ? counts[i.badge] ?? 0 : 0} size="sm" /></NavLink>)}
          </nav>
          <div className="flex min-w-0 items-center gap-0.5 sm:gap-1.5 lg:ml-auto">
            <LangToggle />
            <ThemeToggle className="max-sm:hidden" />
            <MessagesButton />
            <NotificationBell />
            <div className="max-lg:hidden"><AccountMenu /></div>
            <button type="button" className="icon-btn lg:hidden" onClick={() => setMore(true)} aria-label={t('nav.allFeatures')} aria-haspopup="dialog"><Menu className="h-5 w-5" aria-hidden /></button>
          </div>
        </header>
        <VerifyEmailBanner />
        {/* the one thing that stops a courier from offering stays in view; the pages that already say it are left alone */}
        {type === 'delivery' && counts.rules > 0 && !['/delivery', '/delivery/requests', '/delivery/rules', '/delivery/status'].includes(loc.pathname) && (
          <Link to="/delivery/rules" className="sticky top-16 z-20 flex min-h-12 items-center justify-between gap-3 border-b border-warn bg-card px-4 py-2 text-sm font-medium text-warn">
            <span>{t('delivery.rulesPending')}</span><span className="shrink-0 underline">{t('delivery.readRules')}</span>
          </Link>
        )}
        <main id="main" ref={main} tabIndex={-1} className="min-w-0 flex-1 px-4 py-5 pb-6 outline-none lg:px-6 lg:pb-10">
          <Crumbs config={config} title={title} />
          <ErrorBoundary><Suspense fallback={<PageFallback />}><PageTransition key={loc.pathname}><Outlet /></PageTransition></Suspense></ErrorBoundary>
        </main>
        <AppFooter compact clearBar theme className={type === 'admin' ? 'lg:pr-40' : undefined} />
        <nav aria-label={t('nav.quick')} className="fixed inset-x-0 bottom-0 z-40 grid border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden" style={{ gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` }}>
          {bar.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => clsx('relative flex flex-col items-center justify-center gap-1 border-t-2 px-1 text-center text-xs font-medium leading-tight', big ? 'min-h-[4.5rem]' : 'min-h-16', isActive ? 'border-primary bg-primary/12 text-primary' : 'border-transparent text-muted-fg')}>
              <i.icon className={big ? 'h-7 w-7' : 'h-5 w-5'} aria-hidden /><span className="line-clamp-2">{t(i.short ?? i.label)}</span>
              <CountBadge n={i.badge ? counts[i.badge] ?? 0 : 0} size="sm" className="absolute right-3 top-1.5" />
            </NavLink>
          ))}
          <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog" className={clsx('relative flex flex-col items-center justify-center gap-1 text-xs font-medium text-muted-fg', big ? 'min-h-[4.5rem]' : 'min-h-16')}>
            <MoreHorizontal className={big ? 'h-7 w-7' : 'h-5 w-5'} aria-hidden />{t('nav.more')}
            {elsewhere > 0 && <span className="absolute right-4 top-2 h-2.5 w-2.5 rounded-full bg-danger" aria-hidden />}
          </button>
        </nav>
      </div>

      <Modal variant="sheet" open={more} onClose={() => setMore(false)} title={t('nav.allFeatures')}>
        <FeatureNav type={type} config={config} counts={counts} label={title} onPick={() => setMore(false)} onReport={() => setReport(true)} />
        <div className="mt-3 space-y-1 border-t border-border pt-3">
          <NavLink to="/" end className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted"><Home className="h-5 w-5" aria-hidden />{t('nav.home')}</NavLink>
          <div className="flex flex-wrap items-center gap-2 px-1 py-1"><AccountTypeBadge /><ThemeToggle /></div>
          <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted" onClick={doLogout}><LogOut className="h-5 w-5" aria-hidden />{t('nav.logout')}</button>
        </div>
      </Modal>
      <PaletteHost groups={config.groups} actions={config.actions} />
      {report && <Suspense fallback={null}><ReportToAdminDialog open onClose={() => setReport(false)} /></Suspense>}
      {(type === 'user' || type === 'admin') && <Suspense fallback={null}><Shortcuts type={type} /></Suspense>}
      {type === 'delivery' && <Suspense fallback={null}><CourierSync /></Suspense>}
      {type === 'admin' && <Suspense fallback={null}><IdleGuard /></Suspense>}
    </div>
  );
}

/** /app/*: the shell of whichever account type is signed in. */
export function SignedInLayout() {
  const type = useAuth((s) => s.me?.account_type ?? 'user');
  return <AppShell type={type} />;
}
