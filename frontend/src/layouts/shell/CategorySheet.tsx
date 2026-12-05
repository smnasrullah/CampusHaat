import { LayoutGrid } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Accordion, EmptyState, ErrorState, Loading, Sheet } from '@/components/ui';
import { useCategories, useLocalName } from '@/lib/hooks';
import { browseCategory, categoryTree } from './MegaMenu';

/** Every category on a phone: a full-screen sheet, parents as sections with their children inside. */
export function CategorySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const local = useLocalName();
  // read every field here: TanStack Query re-renders only for fields read during render, and the panel below is
  // rendered later (inside the popover / sheet), so its reads alone would not count
  const { data, isError, error, isFetching, refetch } = useCategories();
  const tree = categoryTree(data ?? []);
  const link = 'flex min-h-11 items-center rounded-ui-sm px-2 text-base text-fg hover:bg-muted';
  let body;
  if (data === undefined) body = isError ? <ErrorState compact error={error} onRetry={() => void refetch()} retrying={isFetching} /> : <Loading rows={6} className="h-12" />;
  else if (!tree.length) body = <EmptyState icon={<LayoutGrid className="h-6 w-6" />} title={t('megaMenu.empty')} />;
  else {
    body = (
      <Accordion
        items={tree.map(({ parent, children }) => ({
          id: parent.id,
          title: local(parent),
          content: (
            <ul>
              {children.map((c) => <li key={c.id}><Link to={browseCategory(c)} onClick={onClose} className={link}>{local(c)}</Link></li>)}
              <li><Link to={browseCategory(parent)} onClick={onClose} className={`${link} font-semibold text-primary`}>{t('megaMenu.allIn', { name: local(parent) })}</Link></li>
            </ul>
          ),
        }))}
      />
    );
  }
  return <Sheet open={open} onClose={onClose} side="full" title={t('megaMenu.title')}>{body}</Sheet>;
}
