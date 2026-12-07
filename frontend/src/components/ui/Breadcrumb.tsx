import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

/** Where this page sits. The last crumb is the page itself and is not a link. */
export function Breadcrumb({ items }: { items: { label: string; to?: string }[] }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('ui.breadcrumb')} className="text-sm text-muted-fg">
      <ol className="flex flex-wrap items-center gap-1">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${i}-${item.label}`} className="flex min-w-0 items-center gap-1">
              {last || !item.to
                ? <span aria-current={last ? 'page' : undefined} className="truncate text-fg">{item.label}</span>
                : <Link to={item.to} className="truncate underline-offset-4 hover:text-fg hover:underline">{item.label}</Link>}
              {!last && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
