/** Signs an idle admin out: a warning one minute before, then sign-out. Only the admin's own input counts (the admin
 *  pages poll the server every few seconds, so requests say nothing about whether anyone is there). */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from '@/components/ui';
import '@/i18n/audit';
import { doLogout } from '@/layouts/shell/account';
import { hasActivity, idleState, touch } from './idle';

const CHECK_MS = 5_000;
const INPUT = ['pointerdown', 'keydown', 'pointermove', 'touchstart', 'wheel'] as const;

export default function IdleGuard() {
  const { t } = useTranslation();
  const [warn, setWarn] = useState(false);
  const leaving = useRef(false);

  useEffect(() => {
    let lastWrite = 0;
    const check = () => {
      if (leaving.current) return;
      const state = idleState(Date.now());
      if (state === 'expired') {
        leaving.current = true;
        setWarn(false);
        void doLogout();
      } else setWarn(state === 'warn');
    };
    const onInput = () => {
      const now = Date.now();
      if (now - lastWrite < CHECK_MS || idleState(now) === 'expired') return; // too late: the next check signs out
      lastWrite = now;
      touch(now);
    };
    if (!hasActivity()) touch(Date.now());
    check();
    const timer = setInterval(check, CHECK_MS);
    const onVisible = () => { if (document.visibilityState !== 'hidden') check(); };
    document.addEventListener('visibilitychange', onVisible);
    INPUT.forEach((e) => window.addEventListener(e, onInput, { passive: true, capture: true }));
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      INPUT.forEach((e) => window.removeEventListener(e, onInput, { capture: true }));
    };
  }, []);

  const stay = () => { touch(Date.now()); setWarn(false); };
  return (
    <Modal open={warn} onClose={stay} title={t('adminIdle.title')}>
      <p className="text-sm text-muted-fg">{t('adminIdle.body')}</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={() => { leaving.current = true; void doLogout(); }}>{t('adminIdle.signOut')}</Button>
        <Button autoFocus onClick={stay}>{t('adminIdle.stay')}</Button>
      </div>
    </Modal>
  );
}
