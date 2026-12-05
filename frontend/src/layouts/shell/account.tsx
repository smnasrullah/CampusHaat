import { clsx } from 'clsx';
import { BadgeCheck, Briefcase, ChevronDown, Heart, LogOut, MessageSquare, Package, PlusCircle, ShieldCheck, UserCog } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { useHere } from '@/components/guest';
import { Avatar, LinkButton, Popover, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { withNext } from '@/lib/safeNext';
import { useAuth, WORKSPACE_HOME, type RoleName } from '@/store/auth';

export async function doLogout() {
  try {
    await api.post('/auth/logout');
  } finally {
    useAuth.getState().clear();
    location.href = '/';
  }
}

export function WorkspaceSwitcher({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { me, workspace, setWorkspace } = useAuth();
  const nav = useNavigate();
  if (!me || me.roles.length < 2) return null;
  return (
    <Select
      aria-label={t('nav.workspace')}
      value={me.roles.includes(workspace) ? workspace : 'user'}
      onChange={(e) => { const w = e.target.value as RoleName; setWorkspace(w); nav(WORKSPACE_HOME[w]); }}
      className={clsx('!w-auto min-w-0', className)}
    >
      {me.roles.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
    </Select>
  );
}

/** Members: a menu of their own pages. Guests: log in and sign up, both coming back to this page. */
export function AccountMenu() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const here = useHere();
  if (!me) {
    return (
      <div className="flex items-center gap-1.5">
        <LinkButton to={withNext('/login', here)} variant="ghost" size="sm" className="whitespace-nowrap">{t('nav.login')}</LinkButton>
        <LinkButton to={withNext('/register', here)} size="sm" className="whitespace-nowrap max-sm:hidden">{t('nav.register')}</LinkButton>
      </div>
    );
  }
  const first = me.full_name.split(' ')[0];
  const items = [
    { to: '/app/orders', label: t('nav.orders'), icon: Package },
    { to: '/app/messages', label: t('nav.messages'), icon: MessageSquare },
    { to: '/app/sell', label: t('nav.sell'), icon: PlusCircle },
    { to: '/app/posts', label: t('nav.myPosts'), icon: Briefcase },
    { to: '/app/wishlist', label: t('nav.wishlist'), icon: Heart },
    { to: '/app/profile', label: t('nav.profile'), icon: UserCog },
    { to: '/app/kyc', label: t('nav.kyc'), icon: BadgeCheck },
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
          <WorkspaceSwitcher className="mx-1 mb-1 !w-[calc(100%-0.5rem)]" />
          <ul>
            {items.map((i) => (
              <li key={i.to}><Link to={i.to} onClick={close} className={row}><i.icon className="h-4 w-4 text-muted-fg" aria-hidden />{i.label}</Link></li>
            ))}
          </ul>
          <button type="button" onClick={doLogout} className={clsx(row, 'mt-1 border-t border-border text-danger')}><LogOut className="h-4 w-4" aria-hidden />{t('nav.logout')}</button>
        </nav>
      )}
    </Popover>
  );
}
