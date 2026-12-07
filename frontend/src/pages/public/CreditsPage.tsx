/** Image credits: the ledger in public/credits.json (docs/CREDITS.md), shown as words with a link to each source. */
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Alert, Loading, PageHeader } from '@/components/ui';
import { usePageMeta } from '@/lib/meta';

interface Row { id: string; source_url: string; author: string; licence: string; date: string; edits: string; alt_en: string; alt_bn: string }

function useLedger() {
  return useQuery({
    queryKey: ['credits'],
    staleTime: 60 * 60_000,
    queryFn: async (): Promise<Row[]> => {
      const r = await fetch('/credits.json');
      if (!r.ok) throw new Error(String(r.status));
      return ((await r.json()) as { photos?: Row[] }).photos ?? [];
    },
  });
}

export function CreditsPage() {
  const { t, i18n } = useTranslation();
  usePageMeta({ title: t('credits.title'), description: t('credits.intro') });
  const ledger = useLedger();
  const bn = i18n.language !== 'en';
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={t('credits.title')} />
      <p className="leading-relaxed">{t('credits.intro')}</p>
      <p className="leading-relaxed text-muted-fg">{t('credits.original')}</p>
      {ledger.isPending && <Loading className="h-24" />}
      {ledger.isError && <Alert tone="warn">{t('credits.loadError')}</Alert>}
      {ledger.data?.length === 0 && <p className="text-muted-fg">{t('credits.none')}</p>}
      <ul className="space-y-3">
        {ledger.data?.map((r) => (
          <li key={r.id} className="card space-y-1 p-4 text-sm">
            <p className="font-medium">{bn ? r.alt_bn : r.alt_en}</p>
            <p className="text-muted-fg">{t('credits.by', { author: r.author, licence: r.licence })}</p>
            <p className="text-muted-fg">{t('credits.edits', { edits: r.edits })}</p>
            <a href={r.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 text-primary underline-offset-2 hover:underline">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />{t('credits.source')}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
