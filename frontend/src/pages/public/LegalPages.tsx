/** Terms, privacy, community rules, refunds and delivery. Plain drafts that state only what the software does today
 *  (docs/03-WORKFLOWS.md, docs/06-SECURITY.md); a lawyer has not reviewed them (docs/09). Change them together with
 *  the behaviour, and do not add promises here. */
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Alert, PageHeader } from '@/components/ui';
import { usePolicyText } from '@/i18n/policies';
import { usePageMeta } from '@/lib/meta';

const DOCS = {
  terms: { to: '/terms', sections: ['accounts', 'selling', 'jobs', 'money', 'closing'] },
  privacy: { to: '/privacy', sections: ['store', 'others', 'chats', 'nid', 'delete'] },
  community: { to: '/community', sections: ['honest', 'respect', 'forbidden', 'report'] },
  refunds: { to: '/refunds', sections: ['pay', 'cancel', 'confirm', 'dispute', 'cash'] },
} as const;

function Doc({ name }: { name: keyof typeof DOCS }) {
  const { t } = useTranslation();
  const title = t(`legal.${name}`);
  const doc = usePolicyText().legal.doc[name];
  const sections: Record<string, unknown> = doc;
  usePageMeta({ title, description: doc.intro });
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title={title} />
      <Alert tone="warn">{t('legal.notReviewed')}</Alert>
      <p className="leading-relaxed">{doc.intro}</p>
      {DOCS[name].sections.map((s) => {
        const part = sections[s] as { h: string; b: string };
        return (
          <section key={s} className="space-y-1.5">
            <h2 className="text-lg font-semibold">{part.h}</h2>
            <p className="leading-relaxed text-muted-fg">{part.b}</p>
          </section>
        );
      })}
      <nav aria-label={t('legal.other')} className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-4 text-sm">
        {Object.entries(DOCS).filter(([k]) => k !== name).map(([k, d]) => <Link key={k} to={d.to} className="link inline-flex min-h-9 items-center underline">{t(`legal.${k}`)}</Link>)}
        <Link to="/help" className="link inline-flex min-h-9 items-center underline">{t('help.title')}</Link>
      </nav>
    </div>
  );
}

export const TermsPage = () => <Doc name="terms" />;
export const PrivacyPage = () => <Doc name="privacy" />;
export const CommunityPage = () => <Doc name="community" />;
export const RefundsPage = () => <Doc name="refunds" />;
