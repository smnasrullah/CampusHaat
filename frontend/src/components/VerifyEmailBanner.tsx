import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/store/auth';
import { Alert, Button, LinkButton } from './ui';
import { useVerificationMethods } from './verification';

/** "Not now" lasts until the tab is closed or reloaded: kept in memory only, never in storage. */
let dismissed = false;

/**
 * Asks a signed-in person to prove their Gmail address, only while Gmail codes are switched on and the address is
 * not proven yet. It never blocks anything and leads to the security page's "add Gmail code" step.
 */
export function VerifyEmailBanner() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const { pathname } = useLocation();
  const [hidden, setHidden] = useState(dismissed);
  const methods = useVerificationMethods();
  const on = !!methods.data?.some((m) => m.key === 'email_otp' && m.enabled);
  if (hidden || !me || me.email_verified !== false || !on || pathname === '/app/settings/sessions') return null;
  const close = () => { dismissed = true; setHidden(true); };
  return (
    <div className="mx-auto max-w-7xl px-4 pt-4">
      <Alert tone="primary" action={
        <span className="flex flex-wrap gap-2">
          <LinkButton to="/app/settings/sessions?add=email_otp" size="sm">{t('security.verifyEmailCta')}</LinkButton>
          <Button size="sm" variant="ghost" onClick={close}>{t('security.notNow')}</Button>
        </span>
      }>{t('security.verifyEmailBanner')}</Alert>
    </div>
  );
}
