import { useTranslation } from 'react-i18next';
import { num, taka } from '@/i18n';
import type { Notice } from './api';

/** The words of a notification in the reader's language. The payload is a handful of strings written by the server;
 *  money, statuses, roles and ratings are shown in this language. */
export function useNoticeText(): (n: Pick<Notice, 'title_key' | 'payload'>) => string {
  const { t } = useTranslation();
  return (n) => {
    const p = n.payload;
    return t(n.title_key, {
      ...p,
      amount: p.amount ? taka(p.amount) : '',
      status: p.status ? t(`order.status.${p.status}`) : '',
      role: p.role ? t(`role.${p.role}`) : '',
      action: p.action ? t(`contract.event.${p.action}`) : '',
      rating: p.rating ? num(p.rating) : '',
      quantity: p.quantity ? num(p.quantity) : '',
      defaultValue: t('notice.other'),
    });
  };
}
