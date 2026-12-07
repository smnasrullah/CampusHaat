/** The frame of the delivery, shop and admin consoles: a collapsible sidebar, a top bar with search (Ctrl/⌘ K), breadcrumbs,
 *  and on phones the thumb-reach bottom bar. The page itself is the <Outlet />. */
import { clsx } from 'clsx';
import { Home, LogOut, Menu, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { AppFooter } from '@/components/AppFooter';
import { NotificationBell } from '@/components/NotificationBell';
import { LangToggle, Logo, ThemeToggle } from '@/components/shared';
import { PageTransition } from '@/components/fx/Motion';
import { VerifyEmailBanner } from '@/components/VerifyEmailBanner';
import { Modal } from '@/components/ui';
import { num } from '@/i18n';
import { HOME, useAuth, type RoleName } from '@/store/auth';
import { AccountMenu, AccountTypeBadge, doLogout } from '../shell/account';
import { Crumbs } from './Crumbs';
import { ACTIONS, flat, NAV, type NavItem } from './nav';
import { MessagesLink, PageFallback, SkipLink, useRoleSkin, useRouteFocus } from './parts';
import { openPalette, PaletteHost } from './PaletteHost';
import { useCounts } from './useCounts';

const AdminShortcuts = lazy(() => import('@/pages/admin/AdminShortcuts'));

const KEY = 'ch-sidebar';
const readCollapsed = () => { try { return localStorage.getItem(KEY) === 'collapsed'; } catch { return false; } };

function Badge({ n, className }: { n: number; className?: string }) {
  const { t } = useTranslation();
  if (n <= 0) return null;
  return <span className={clsx('grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold tabular-nums text-danger-fg', className)}><span aria-hidden>{num(n)}</span><span className="sr-only">{t('nav.waiting', { n: num(n) })}</span></span>;
}

function SideItem({ i, count, collapsed, role }: { i: NavItem; count: number; collapsed: boolean; role: RoleName }) {
  const { t } = useTranslation();
  return (
    <NavLink to={i.to} end={i.end} title={collapsed ? t(i.label) : undefined}
      className={({ isActive }) => clsx('relative flex items-center gap-3 rounded-ui-md px-3 text-sm font-medium', role === 'admin' ? 'min-h-10' : 'min-h-11', collapsed && 'justify-center px-0', isActive ? 'bg-primary text-primary-fg' : 'hover:bg-muted')}>
      <i.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
      <span className={clsx('min-w-0 flex-1 truncate', collapsed && 'sr-only')}>{t(i.label)}</span>
      {collapsed ? <Badge n={count} className="absolute -right-0.5 -top-0.5 !h-4 !min-w-4 !px-1 !text-[10px]" /> : <Badge n={count} />}
    </NavLink>
  );
}

export function ConsoleShell({ role, title }: { role: Exclude<RoleName, 'user'>; title: string }) {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const loc = useLocation();
  const main = useRef<HTMLElement>(null);
  const groups = NAV[role];
  const items = flat(groups);
  const counts = useCounts(role);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [more, setMore] = useState(false);
  useRoleSkin(role);
  useRouteFocus(main);
  useEffect(() => setMore(false), [loc.pathname]);
  const toggle = () => setCollapsed((v) => { try { localStorage.setItem(KEY, v ? 'open' : 'collapsed'); } catch { /* private mode */ } return !v; });

  const bar = items.filter((i) => i.bar).slice(0, 4);
  const big = role === 'delivery';
  const slots = bar.length + (items.length > bar.length ? 1 : 0);
  const waiting = Object.values(counts).reduce((s, n) => s + (n > 0 ? n : 0), 0);

  return (
    <div data-cursor={role === 'admin' ? 'system' : undefined} className="min-h-screen lg:grid lg:grid-cols-[var(--side)_minmax(0,1fr)]" style={{ '--side': collapsed ? '4.5rem' : '16rem' } as React.CSSProperties}>
      <SkipLink />
      <aside className="sticky top-0 hidden h-screen border-r border-border bg-card lg:flex lg:flex-col">
        <div className={clsx('flex h-16 shrink-0 items-center border-b border-border', collapsed ? 'justify-center' : 'px-5')}>{collapsed ? <Logo to={HOME[role]} compact /> : <Logo to={HOME[role]} />}</div>
        {!collapsed && <p className="px-5 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-muted-fg">{title}</p>}
        <nav aria-label={title} className={clsx('min-h-0 flex-1 overflow-y-auto px-3 pb-3', collapsed && 'pt-3')}>
          {groups.map((g, gi) => (
            <div key={g.title ?? gi} className={gi ? 'mt-3' : ''}>
              {g.title && !collapsed && <p className="px-3 pb-1 pt-2 text-xs font-semibold text-muted-fg">{t(g.title)}</p>}
              {g.title && collapsed && <hr className="my-2 border-border" />}
              <ul className="space-y-0.5">{g.items.map((i) => <li key={i.to}><SideItem i={i} count={i.badge ? counts[i.badge] ?? 0 : 0} collapsed={collapsed} role={role} /></li>)}</ul>
            </div>
          ))}
        </nav>
        <div className={clsx('border-t border-border p-3 text-sm', collapsed && 'flex flex-col items-center gap-2')}>
          {!collapsed && <><p className="truncate px-1 font-medium">{me?.full_name}</p><AccountTypeBadge className="ml-1 mt-1" /></>}
          <Link to="/" className={clsx('mt-1 flex min-h-9 items-center gap-2 rounded-ui-sm px-1 text-xs text-muted-fg hover:text-fg', collapsed && 'justify-center')} title={t('nav.home')}><Home className="h-4 w-4" aria-hidden /><span className={collapsed ? 'sr-only' : ''}>{t('nav.home')}</span></Link>
          <button type="button" onClick={toggle} aria-pressed={collapsed} className="flex min-h-9 w-full items-center gap-2 rounded-ui-sm px-1 text-xs text-muted-fg hover:text-fg max-lg:hidden">
            {collapsed ? <PanelLeftOpen className="mx-auto h-4 w-4" aria-hidden /> : <PanelLeftClose className="h-4 w-4" aria-hidden />}
            <span className={collapsed ? 'sr-only' : ''}>{t(collapsed ? 'nav.expand' : 'nav.collapse')}</span>
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-bg/95 px-3 backdrop-blur sm:px-4">
          <div className="lg:hidden"><Logo to={HOME[role]} /></div>
          <button type="button" onClick={openPalette} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K"
            className="ml-1 flex h-10 min-w-0 items-center gap-2 rounded-ui-md border border-field-border bg-card px-3 text-sm text-muted-fg hover:text-fg max-lg:ml-auto max-lg:w-10 max-lg:justify-center max-lg:px-0 lg:w-80">
            <Search className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate max-lg:sr-only">{t('palette.placeholder')}</span>
            <kbd className="ml-auto rounded border border-border px-1.5 text-[11px] max-lg:hidden" aria-hidden>Ctrl K</kbd>
          </button>
          <div className="ml-auto flex min-w-0 items-center gap-0.5 sm:gap-1.5 lg:ml-auto">
            <LangToggle />
            <ThemeToggle className="max-sm:hidden" />
            <MessagesLink className="max-sm:hidden" />
            <NotificationBell />
            <div className="max-lg:hidden"><AccountMenu /></div>
            <button type="button" className="icon-btn lg:hidden" onClick={() => setMore(true)} aria-label={t('nav.menu')} aria-haspopup="dialog"><Menu className="h-5 w-5" aria-hidden /></button>
          </div>
        </header>
        <VerifyEmailBanner />
        <main id="main" ref={main} tabIndex={-1} className="min-w-0 flex-1 px-4 py-5 pb-6 outline-none lg:px-6 lg:pb-10">
          <Crumbs role={role} title={title} groups={groups} />
          <Suspense fallback={<PageFallback />}><PageTransition key={loc.pathname}><Outlet /></PageTransition></Suspense>
        </main>
        <AppFooter compact clearBar className={role === 'admin' ? 'lg:pr-40' : undefined} />
        {/* thumb-friendly bottom bar on phones: couriers live on their phones */}
        <nav aria-label={t('nav.quick')} className="fixed inset-x-0 bottom-0 z-40 grid border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden" style={{ gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` }}>
          {bar.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => clsx('relative flex flex-col items-center justify-center gap-1 border-t-2 px-1 text-center text-xs font-medium leading-tight', big ? 'min-h-[4.5rem]' : 'min-h-16', isActive ? 'border-primary bg-primary/12 text-primary' : 'border-transparent text-muted-fg')}>
              <i.icon className={big ? 'h-7 w-7' : 'h-5 w-5'} aria-hidden /><span className="line-clamp-2">{t(i.label)}</span>
              <Badge n={i.badge ? counts[i.badge] ?? 0 : 0} className="absolute right-3 top-1.5 !h-4 !min-w-4 !px-1 !text-[10px]" />
            </NavLink>
          ))}
          {items.length > bar.length && (
            <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog" className={clsx('relative flex flex-col items-center justify-center gap-1 text-xs font-medium text-muted-fg', big ? 'min-h-[4.5rem]' : 'min-h-16')}>
              <MoreHorizontal className={big ? 'h-7 w-7' : 'h-5 w-5'} aria-hidden />{t('nav.more')}
              {waiting > 0 && <span className="absolute right-4 top-2 h-2.5 w-2.5 rounded-full bg-danger" aria-hidden />}
            </button>
          )}
        </nav>
      </div>

      <Modal variant="sheet" open={more} onClose={() => setMore(false)} title={title}>
        <nav aria-label={t('nav.menu')} className="space-y-1">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => clsx('flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted', isActive && 'bg-primary/12 text-primary')}>
              <i.icon className="h-5 w-5" aria-hidden /><span className="flex-1">{t(i.label)}</span><Badge n={i.badge ? counts[i.badge] ?? 0 : 0} />
            </NavLink>
          ))}
          <NavLink to="/app/messages" className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted">{t('nav.messages')}</NavLink>
          <NavLink to="/" end className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted"><Home className="h-5 w-5" aria-hidden />{t('nav.home')}</NavLink>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3"><AccountTypeBadge /><ThemeToggle /></div>
          <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted" onClick={doLogout}><LogOut className="h-5 w-5" aria-hidden />{t('nav.logout')}</button>
        </nav>
      </Modal>
      <PaletteHost groups={groups} actions={ACTIONS[role]} />
      {role === 'admin' && <Suspense fallback={null}><AdminShortcuts /></Suspense>}
    </div>
  );
}
