import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui';

export function DraftNote({ text, onDiscard }: { text: string; onDiscard: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-fg">
      <p>{text}</p>
      <Button type="button" variant="secondary" size="sm" onClick={onDiscard}>{t('draft.discard')}</Button>
    </div>
  );
}
