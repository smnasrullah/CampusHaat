import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Breadcrumb } from '@/components/ui';
import { HOME, type RoleName } from '@/store/auth';
import { itemFor, type NavGroup } from './nav';

/** Console › page › details. Nothing on the console's own first page: its title says it. */
export function Crumbs({ role, title, groups }: { role: RoleName; title: string; groups: NavGroup[] }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const current = itemFor(groups, pathname);
  if (!current || pathname === HOME[role]) return null;
  const deeper = pathname.slice(current.to.length).split('/').some(Boolean);
  const trail = [{ label: title, to: HOME[role] }, deeper ? { label: t(current.label), to: current.to } : { label: t(current.label) }];
  if (deeper) trail.push({ label: t('nav.details') });
  return <div className="mb-3"><Breadcrumb items={trail} /></div>;
}
