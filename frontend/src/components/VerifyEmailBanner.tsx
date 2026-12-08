import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/store/auth';
import { Alert, Button, LinkButton } from './ui';
import { useVerificationMethods } from './verification';

/** "Not now" lasts until the tab is closed or reloaded: kept in memory only, never in storage, and per account (an
 *  account signed in later in the same tab is still asked). */
const dismissed = new Set<string>();

/**
 * Asks a signed-in person to prove their Gmail address, only while Gmail codes are switched on and the address is
 * not proven yet. It never blocks anything and leads to the security page's "add Gmail code" step.
 */
export function VerifyEmailBanner() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const { pathname } = useLocation();
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const methods = useVerificationMethods();
  const on = !!methods.data?.some((m) => m.key === 'email_otp' && m.enabled);
  if (!me || hiddenFor === me.id || dismissed.has(me.id) || me.email_verified !== false || !on || pathname === '/app/settings/security') return null;
  const close = () => { dismissed.add(me.id); setHiddenFor(me.id); };
  return (
    <div className="mx-auto max-w-7xl px-4 pt-4">
      <Alert tone="primary" action={
        <span className="flex flex-wrap gap-2">
          <LinkButton to="/app/settings/security?add=email_otp" size="sm">{t('security.verifyEmailCta')}</LinkButton>
          <Button size="sm" variant="ghost" onClick={close}>{t('security.notNow')}</Button>
        </span>
      }>{t('security.verifyEmailBanner')}</Alert>
    </div>
  );
}
