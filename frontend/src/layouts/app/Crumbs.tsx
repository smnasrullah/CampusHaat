import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Breadcrumb } from '@/components/ui';
import { itemFor, type NavConfig } from './navConfig';

/** Console › page › details. Nothing on the account type's own first page: its title says it. */
export function Crumbs({ config, title }: { config: NavConfig; title: string }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const current = itemFor(config, pathname);
  if (!current || pathname === config.home) return null;
  const deeper = pathname.slice(current.to.length).split('/').some(Boolean);
  const trail = [{ label: title, to: config.home }, deeper ? { label: t(current.label), to: current.to } : { label: t(current.label) }];
  if (deeper) trail.push({ label: t(pathname.endsWith('/edit') ? 'nav.edit' : 'nav.details') });
  return <div className="mb-3"><Breadcrumb items={trail} /></div>;
}
