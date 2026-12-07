/** Any address the app does not know: a clear page with a way back (it used to redirect home without a word). */
import { useTranslation } from 'react-i18next';
import { NotFoundArt } from '@/components/art';
import { LinkButton } from '@/components/ui';
import { usePageMeta } from '@/lib/meta';

export function NotFoundPage() {
  const { t } = useTranslation();
  usePageMeta({ title: t('notFound.title'), noindex: true });
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-12 text-center">
      <NotFoundArt />
      <h1 className="text-2xl font-bold">{t('notFound.title')}</h1>
      <p className="text-muted-fg">{t('notFound.hint')}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <LinkButton to="/">{t('notFound.home')}</LinkButton>
        <LinkButton to="/browse" variant="secondary">{t('notFound.browse')}</LinkButton>
      </div>
    </div>
  );
}
