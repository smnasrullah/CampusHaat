/** What people without a full account see where an account is needed: the prompt, the gate card and the banner. */
import { X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { withNext } from '@/lib/safeNext';
import { LOGIN_PATH, useAuth } from '@/store/auth';
import { LinkButton, Modal } from './ui';
import type { Size } from './ui/buttonClass';

/** The page the visitor is on, to come back to. */
export function useHere(): string {
  const { pathname, search } = useLocation();
  return pathname + search;
}

export function JoinButtons({ size, className }: { size?: Size; className?: string }) {
  const { t } = useTranslation();
  const here = useHere();
  return (
    <div className={className ?? 'flex flex-wrap gap-3'}>
      <LinkButton to={withNext('/join', here)} size={size}>{t('nav.register')}</LinkButton>
      <LinkButton to={withNext('/login', here)} size={size} variant="secondary">{t('nav.login')}</LinkButton>
    </div>
  );
}

/**
 * Signed in, but with a delivery / shop / admin account: buying, the cart and jobs belong to a student / teacher
 * account, a separate account with its own sign-in.
 */
function UserAccountButton({ size }: { size?: Size }) {
  const { t } = useTranslation();
  return <LinkButton to={LOGIN_PATH.user} size={size} variant="secondary">{t('guest.userAccountCta')}</LinkButton>;
}

/** Opened by a button that needs a student / teacher account. */
export function AccountPrompt({ open, onClose, text }: { open: boolean; onClose: () => void; text: string }) {
  const { t } = useTranslation();
  const signedIn = useAuth((s) => !!s.me);
  return (
    <Modal open={open} onClose={onClose} title={t(signedIn ? 'guest.otherTypeTitle' : 'guest.promptTitle')}>
      <p className="mb-5 text-sm text-muted-fg">{signedIn ? t('guest.otherTypeText') : text}</p>
      {signedIn ? <UserAccountButton /> : <JoinButtons />}
    </Modal>
  );
}

const BARS = ['w-11/12', 'w-full', 'w-9/12', 'w-10/12', 'w-6/12'];

/**
 * Where the rest of something would be. The faded lines are only shapes: the server never sent the hidden text, and
 * there is nothing underneath to uncover.
 */
export function GateCard({ title, text }: { title: string; text: string }) {
  const { t } = useTranslation();
  const signedIn = useAuth((s) => !!s.me);
  return (
    <section className="card awning overflow-hidden" data-testid="gate">
      <div aria-hidden className="space-y-2.5 px-5 pt-4 [mask-image:linear-gradient(black,transparent)]">
        {BARS.map((w) => <div key={w} className={`h-3 rounded-full bg-muted-fg/25 blur-[2px] ${w}`} />)}
      </div>
      <div className="space-y-3 p-5">
        <h2 className="text-xl font-bold leading-snug">{title}</h2>
        <p className="text-sm text-muted-fg">{signedIn ? t('guest.otherTypeText') : text}</p>
        {signedIn ? <UserAccountButton size="lg" /> : <JoinButtons size="lg" />}
      </div>
    </section>
  );
}

const DISMISSED = 'ch-guest-banner';

const wasDismissed = () => {
  try {
    return localStorage.getItem(DISMISSED) === '1';
  } catch {
    return false;
  }
};

// shared, so the footer can leave room for the floating card while it is on screen
let dismissed = wasDismissed();
const watchers = new Set<() => void>();
const watch = (cb: () => void) => { watchers.add(cb); return () => { watchers.delete(cb); }; };

/** True while the visitors' floating card is on screen (a guest who has not closed it). */
export function useGuestBannerShown(): boolean {
  const guest = useAuth((s) => s.ready && !s.me);
  const closed = useSyncExternalStore(watch, () => dismissed);
  return guest && !closed;
}

/** One line of invitation for visitors; closing it is remembered. */
export function GuestBanner() {
  const { t } = useTranslation();
  const show = useGuestBannerShown();
  const here = useHere();
  if (!show) return null;
  const close = () => {
    try { localStorage.setItem(DISMISSED, '1'); } catch { /* closed for this visit only */ }
    dismissed = true;
    watchers.forEach((cb) => cb());
  };
  // a floating card, not a strip above the page: it arrives after the session check, and a strip would push the content
  // down under the reader (layout shift). Above the tab bar on phones, at the bottom left on wide screens.
  return (
    <aside aria-label={t('guest.bannerTitle')}
      className="anim-rise fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 rounded-ui-lg border border-primary/30 bg-card shadow-e3 lg:inset-x-auto lg:bottom-6 lg:left-6 lg:max-w-sm">
      <div className="flex items-center gap-2 py-2 pl-4 pr-1 text-sm">
        <p className="min-w-0 flex-1">{t('guest.bannerTitle')} <LinkButton to={withNext('/join', here)} variant="ghost" size="sm" className="!px-2 underline">{t('guest.bannerCta')}</LinkButton></p>
        <button type="button" className="icon-btn shrink-0" onClick={close} aria-label={t('common.close')}><X className="h-4 w-4" aria-hidden /></button>
      </div>
    </aside>
  );
}
