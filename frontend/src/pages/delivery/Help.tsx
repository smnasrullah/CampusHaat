/** Questions a courier asks: rules, offers, the handoff, money and disputes. */
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LinkButton, PageHeader } from '@/components/ui';
import '@/i18n/courier';

const QUESTIONS = ['rules', 'offers', 'fee', 'handoff', 'offline', 'payout', 'dispute', 'privacy'] as const;

export function DeliveryHelp() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={t('nav.courierHelp')} />
      <div className="card divide-y divide-border">
        {QUESTIONS.map((q) => (
          <details key={q} className="group px-4">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 font-semibold">{t(`courier.help.${q}.q`)}<ChevronDown className="h-5 w-5 shrink-0 transition-transform group-open:rotate-180" aria-hidden /></summary>
            <p className="max-w-prose pb-4 leading-relaxed text-muted-fg">{t(`courier.help.${q}.a`)}</p>
          </details>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        <LinkButton to="/delivery/rules" variant="secondary" size="lg">{t('nav.rules')}</LinkButton>
        <LinkButton to="/help" variant="ghost" size="lg">{t('help.title')}</LinkButton>
      </div>
    </div>
  );
}
