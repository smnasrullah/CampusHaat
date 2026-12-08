import { clsx } from 'clsx';
import { BadgeCheck, Home, Package, Search, ShieldCheck, Store, Truck, Wallet, Wrench } from 'lucide-react';
import { Suspense, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation } from 'react-router-dom';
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
import { type RoleName } from '@/store/auth';
import { AppShell } from './app/AppShell';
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

// ======================================================= signed-in shells
/** Every account type's pages are drawn by one config-driven shell (layouts/app). */
export { SignedInLayout } from './app/AppShell';
export const DeliveryLayout = () => <AppShell type="delivery" />;
export const ShopLayout = () => <AppShell type="shop" />;
export const AdminLayout = () => <AppShell type="admin" />;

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
