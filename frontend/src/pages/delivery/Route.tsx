import { useTranslation } from 'react-i18next';
import { useAreaName } from './common';

/** Pickup to drop, top to bottom: no map needed. */
export function DeliveryRoute({ pickup, drop }: { pickup: string | null; drop: string | null }) {
  const { t } = useTranslation();
  const area = useAreaName();
  return (
    <ol className="relative space-y-3 border-l-2 border-dashed border-field-border pl-5">
      <li className="relative"><span className="absolute -left-[1.7rem] top-1.5 h-3 w-3 rounded-full border-2 border-primary bg-card" aria-hidden /><span className="block text-xs text-muted-fg">{t('delivery.pickupFrom')}</span><b className="text-lg">{area(pickup)}</b></li>
      <li className="relative"><span className="absolute -left-[1.7rem] top-1.5 h-3 w-3 rounded-full bg-primary" aria-hidden /><span className="block text-xs text-muted-fg">{t('delivery.dropTo')}</span><b className="text-lg">{area(drop)}</b></li>
    </ol>
  );
}
