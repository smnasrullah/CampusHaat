/** Terms and privacy. The legal texts are not written yet (owner decision 12 in docs/09): these pages say so, and
 *  state only what the software actually does today (docs/06-SECURITY.md). Do not add promises here. */
import { useTranslation } from 'react-i18next';
import { Alert, PageHeader } from '@/components/ui';

function Draft({ title, points }: { title: string; points: string[] }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={title} />
      <Alert tone="warn">{t('legal.notPublished')}</Alert>
      <ul className="list-disc space-y-2 pl-5 leading-relaxed">{points.map((k) => <li key={k}>{t(k)}</li>)}</ul>
    </div>
  );
}

export function TermsPage() {
  const { t } = useTranslation();
  return <Draft title={t('legal.terms')} points={['legal.termsOneAccount', 'legal.termsNid', 'legal.termsMoney']} />;
}

export function PrivacyPage() {
  const { t } = useTranslation();
  return <Draft title={t('legal.privacy')} points={['legal.privacyEncrypted', 'legal.privacyNid', 'legal.privacyPassword']} />;
}
