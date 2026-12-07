import { clsx } from 'clsx';
import { GraduationCap, ShieldCheck, Truck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Logo } from '@/components/brand/Logo';
import { startTour } from '@/lib/tour';
import { AppFooter } from '@/components/AppFooter';
import { useGuestBannerShown } from '@/components/guest';
import { LangToggle, ThemeToggle } from '@/components/shared';
import { num } from '@/i18n';

/** Three things that are true of every trade here, the links, and the language and theme. */
export function Footer() {
  const { t } = useTranslation();
  const banner = useGuestBannerShown(); // the visitors' card floats over the bottom of the page: leave room under the last row
  const trust = [
    { icon: ShieldCheck, title: t('footer.trustNid'), text: t('footer.trustNidText') },
    { icon: Truck, title: t('footer.trustCourier'), text: t('footer.trustCourierText') },
    { icon: GraduationCap, title: t('footer.trustCampus'), text: t('footer.trustCampusText') },
  ];
  const links = [
    { to: '/browse', label: t('nav.browse') }, { to: '/jobs', label: t('nav.jobs') }, { to: '/universities', label: t('nav.universities') },
    { to: '/how-it-works', label: t('home.howTitle') }, { to: '/app/sell', label: t('nav.sell') }, { to: '/terms', label: t('legal.terms') }, { to: '/privacy', label: t('legal.privacy') },
  ];
  return (
    <footer aria-label={t('footer.label')} className={clsx('mt-12 border-t border-border bg-surface-2/60', banner ? 'pb-44 lg:pb-24' : 'pb-20 lg:pb-0')}>
      <div className="mx-auto max-w-7xl px-4">
        <ul className="grid gap-6 border-b border-border py-8 md:grid-cols-3">
          {trust.map((x) => (
            <li key={x.title} className="flex gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-ui-md bg-primary-soft text-primary" aria-hidden><x.icon className="h-5 w-5" /></span>
              <div><p className="font-semibold">{x.title}</p><p className="mt-0.5 text-sm text-muted-fg">{x.text}</p></div>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-start justify-between gap-6 py-8">
          <div className="max-w-xs space-y-2">
            <Logo />
            <p className="text-sm text-muted-fg">{t('app.tagline')}</p>
          </div>
          <nav aria-label={t('footer.explore')}>
            <p className="mb-2 text-sm font-semibold">{t('footer.explore')}</p>
            <ul className="grid grid-cols-2 gap-x-8 gap-y-1 text-sm">
              {links.map((l) => <li key={l.to}><Link to={l.to} className="inline-flex min-h-9 items-center text-muted-fg hover:text-fg hover:underline">{l.label}</Link></li>)}
              <li><button type="button" onClick={startTour} className="inline-flex min-h-9 items-center text-muted-fg hover:text-fg hover:underline">{t('tour.start')}</button></li>
            </ul>
          </nav>
          <div>
            <p className="mb-2 text-sm font-semibold">{t('footer.settings')}</p>
            <div className="flex items-center gap-1"><LangToggle /><ThemeToggle /></div>
          </div>
        </div>
        <p className="border-t border-border py-4 text-center text-xs text-muted-fg">© {num(new Date().getFullYear(), { useGrouping: false })} {t('app.name')}</p>
      </div>
      <AppFooter nested />
    </footer>
  );
}
