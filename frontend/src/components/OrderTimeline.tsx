/** An order's events, newest last: status, when, and the note (system notes in the reader's language). */
import { Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { dateFmt } from '@/i18n';
import type { Order } from '@/lib/api';
import { noteText } from '@/lib/orderNotes';

export function OrderTimeline({ o }: { o: Order }) {
  const { t } = useTranslation();
  return (
    <ol className="relative space-y-5 border-l border-border pl-6">
      {o.events.map((e, i) => (
        <li key={i} className="relative">
          <span className="absolute -left-[31px] top-1 h-4 w-4 rounded-full bg-primary ring-4 ring-card" aria-hidden />
          <p className="text-sm font-semibold">{t(`order.status.${e.to_status}`, { defaultValue: e.to_status })}</p>
          <p className="flex items-center gap-1 text-xs text-muted-fg"><Clock className="h-3 w-3" aria-hidden />{dateFmt(e.created_at)}</p>
          {noteText(e.note, t) && <p className="mt-0.5 break-words text-xs text-muted-fg">{noteText(e.note, t)}</p>}
        </li>
      ))}
    </ol>
  );
}
