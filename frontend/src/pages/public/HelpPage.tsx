/** Common questions. Each answer describes what the software does; the policy pages have the longer version. */
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/ui';
import { usePolicyText } from '@/i18n/policies';
import { usePageMeta } from '@/lib/meta';
import { usePublicConfig } from '@/lib/publicConfig';

const QUESTIONS = ['account', 'sell', 'buy', 'fee', 'wrong', 'job', 'message', 'password', 'leave', 'keys', 'contact', 'closed'] as const;
const LINKS = [['/refunds', 'legal.refunds'], ['/community', 'legal.community'], ['/terms', 'legal.terms'], ['/privacy', 'legal.privacy'], ['/how-it-works', 'home.howTitle']] as const;

export function HelpPage() {
  const { t } = useTranslation();
  const { help } = usePolicyText();
  const form = usePublicConfig().data?.feedback_form_url; // the one way in for someone who cannot sign in
  usePageMeta({ title: t('help.title'), description: help.intro });
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={t('help.title')} />
      <p className="text-muted-fg">{help.intro}</p>
      <div className="divide-y divide-border rounded-ui-md border border-border bg-card">
        {QUESTIONS.map((q) => (
          <details key={q} className="px-4">
            <summary className="min-h-11 cursor-pointer py-3 font-medium">{help.q[q]}</summary>
            <p className="pb-4 leading-relaxed text-muted-fg">{help.a[q]}</p>
            {q === 'closed' && form && <a className="link mb-3 inline-flex min-h-11 items-center underline" href={form} target="_blank" rel="noopener noreferrer">{t('nav.feedbackForm')}</a>}
          </details>
        ))}
      </div>
      <nav aria-label={t('legal.other')} className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {LINKS.map(([to, label]) => <Link key={to} to={to} className="link inline-flex min-h-9 items-center underline">{t(label)}</Link>)}
      </nav>
    </div>
  );
}
