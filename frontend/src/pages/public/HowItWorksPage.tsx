/** /how-it-works: the animated story for each kind of account (features/howItWorks). */
import { useTranslation } from 'react-i18next';
import HowItWorks from '@/features/howItWorks';
import { usePageMeta } from '@/lib/meta';

export function HowItWorksPage() {
  const { t } = useTranslation();
  usePageMeta({ title: t('how.title'), description: t('how.sub') });
  return (
    <div className="space-y-5">
      <header className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">{t('how.title')}</h1>
        <p className="mt-2 text-muted-fg sm:text-lg">{t('how.sub')}</p>
      </header>
      <HowItWorks mode="page" />
    </div>
  );
}
