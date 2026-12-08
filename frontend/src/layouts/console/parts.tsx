/** Small pieces every layout shares: the role skin, focus after moving page, the skip link. */
import { useEffect, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Loading } from '@/components/ui';
import type { RoleName } from '@/store/auth';

/** Each role has its own skin (see index.css [data-role]). */
export function useRoleSkin(role: RoleName) {
  useEffect(() => {
    document.documentElement.dataset.role = role;
    return () => {
      document.documentElement.dataset.role = 'user';
    };
  }, [role]);
}

/** After moving to another page: start at the top, with the keyboard and screen reader at its content. */
export function useRouteFocus(main: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  const last = useRef(pathname);
  useEffect(() => {
    if (last.current === pathname) return; // first load: leave focus alone
    last.current = pathname;
    scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname, main]);
}

export function SkipLink() {
  const { t } = useTranslation();
  return <a href="#main" className="sr-only z-[60] rounded-lg bg-primary px-4 py-3 font-medium text-primary-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-3">{t('common.skipToContent')}</a>;
}

export const PageFallback = () => <div className="py-4"><Loading className="h-24" /></div>;
