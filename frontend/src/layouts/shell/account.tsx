import { clsx } from 'clsx';
import { Briefcase, ChevronDown, GraduationCap, Heart, LayoutDashboard, Compass, LogOut, MessageSquare, MessageSquareText, Package, PlusCircle, ShieldCheck, Store, Truck, UserCog } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useHere } from '@/components/guest';
import { Avatar, LinkButton, Popover } from '@/components/ui';
import { api } from '@/lib/api';
import { usePublicConfig } from '@/lib/publicConfig';
import { withNext } from '@/lib/safeNext';
import { startTour } from '@/lib/tour';
import { HOME, useAuth, type AccountType } from '@/store/auth';

export async function doLogout() {
  try {
    await api.post('/auth/logout');
  } finally {
    useAuth.getState().clear();
    location.href = '/';
  }
}

const TYPE_ICON: Record<AccountType, typeof Truck> = { user: GraduationCap, delivery: Truck, shop: Store, admin: ShieldCheck };

/** Which of the person's accounts is signed in here (each type is a separate account with its own sign-in). */
export function AccountTypeBadge({ className }: { className?: string }) {
  const { t } = useTranslation();
  const type = useAuth((s) => s.me?.account_type);
  if (!type) return null;
  const Icon = TYPE_ICON[type];
  return (
    <span data-skin={type} className={clsx('inline-flex h-7 w-fit items-center gap-1.5 whitespace-nowrap rounded-full bg-primary-soft px-2.5 text-xs font-semibold text-primary', className)}>
      <Icon className="h-3.5 w-3.5" aria-hidden /><span className="sr-only">{t('nav.accountType')}: </span>{t(`role.${type}`)}
    </span>
  );
}

/** Members: a menu of their own pages. Guests: log in and sign up, both coming back to this page. */
export function AccountMenu() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const here = useHere();
  const form = usePublicConfig().data?.feedback_form_url;
  if (!me) {
    return (
      <div className="flex items-center gap-1.5">
        <LinkButton to={withNext('/login', here)} variant="ghost" size="sm" className="whitespace-nowrap">{t('nav.login')}</LinkButton>
        <LinkButton to={withNext('/join', here)} size="sm" className="whitespace-nowrap max-sm:hidden">{t('nav.register')}</LinkButton>
      </div>
    );
  }
  const first = me.full_name.split(' ')[0];
  const member = me.account_type === 'user';
  const items = [
    ...(member ? [] : [{ to: HOME[me.account_type], label: t(`nav.console_${me.account_type}`), icon: LayoutDashboard }]),
    ...(member ? [{ to: '/app/orders', label: t('nav.orders'), icon: Package }] : []),
    { to: '/app/messages', label: t('nav.messages'), icon: MessageSquare },
    ...(member ? [
      { to: '/app/sell', label: t('nav.sell'), icon: PlusCircle },
      { to: '/app/posts', label: t('nav.myPosts'), icon: Briefcase },
      { to: '/app/wishlist', label: t('nav.wishlist'), icon: Heart },
    ] : []),
    { to: '/app/profile', label: t('nav.profile'), icon: UserCog },
    { to: '/app/settings/sessions', label: t('nav.security'), icon: ShieldCheck },
  ];
  const row = 'flex min-h-11 w-full items-center gap-3 rounded-ui-sm px-3 text-sm font-medium hover:bg-muted focus-visible:bg-muted';
  return (
    <Popover
      label={t('nav.account')}
      trigger={
        <button type="button" className="flex h-11 max-w-40 items-center gap-2 rounded-full pl-1 pr-2 hover:bg-muted">
          <Avatar name={me.full_name} size={32} />
          <span className="truncate text-sm font-medium max-xl:sr-only">{first}</span>
          <span className="sr-only">{t('nav.account')}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-fg max-xl:hidden" aria-hidden />
        </button>
      }
    >
      {(close) => (
        <nav aria-label={t('nav.account')}>
          <p className="truncate px-3 pb-2 pt-1 text-xs text-muted-fg">{t('nav.signedInAs', { name: me.full_name })}</p>
          <AccountTypeBadge className="mx-3 mb-2" />
          <ul>
            {items.map((i) => (
              <li key={i.to}><Link to={i.to} onClick={close} className={row}><i.icon className="h-4 w-4 text-muted-fg" aria-hidden />{i.label}</Link></li>
            ))}
          </ul>
          {form && <a href={form} target="_blank" rel="noopener noreferrer" onClick={close} className={row}><MessageSquareText className="h-4 w-4 text-muted-fg" aria-hidden />{t('footer.feedback')}</a>}
          <button type="button" onClick={() => { close(); startTour(); }} className={row}><Compass className="h-4 w-4 text-muted-fg" aria-hidden />{t('tour.start')}</button>
          <button type="button" onClick={doLogout} className={clsx(row, 'mt-1 border-t border-border text-danger')}><LogOut className="h-4 w-4" aria-hidden />{t('nav.logout')}</button>
        </nav>
      )}
    </Popover>
  );
}
