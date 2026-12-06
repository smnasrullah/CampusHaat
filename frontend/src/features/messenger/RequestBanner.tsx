import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@/components/ui';
import { api, errorMessage, type Conversation } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { otherOf } from './util';

/** A message request: the person it is addressed to accepts, declines or blocks; the one who wrote sees what is allowed meanwhile. */
export function RequestBanner({ conv, onDone }: { conv: Conversation; onDone?: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const meId = useAuth((s) => s.me?.id) ?? '';
  const other = otherOf(conv, meId);
  const name = other?.name ?? conv.title ?? '';
  const act = useMutation({
    mutationFn: async (what: 'accept' | 'decline' | 'block') => {
      if (what === 'block') await api.post('/blocks', { user_id: other!.id });
      else await api.post(`/conversations/${conv.id}/request/${what}`);
    },
    onSuccess: (_, what) => {
      void qc.invalidateQueries({ queryKey: ['convs'] });
      void qc.invalidateQueries({ queryKey: ['unread'] });
      if (what !== 'accept') onDone?.();
    },
  });

  if (conv.request_state === 'pending' && conv.requested_by_me) return <div className="px-3 pt-3"><Alert tone="primary">{t('chat.waiting', { name })}</Alert></div>;
  // `declined` never reaches the app: the requester keeps seeing "pending" and the one who declined no longer sees the chat
  if (conv.request_state !== 'pending') return null;
  return (
    <div className="space-y-2 border-b border-border bg-muted/50 p-3" role="region" aria-label={t('chat.requestTitle')}>
      <p className="text-sm font-semibold">{t('chat.requestFrom', { name })}</p>
      <p className="text-xs text-muted-fg">{t('chat.requestHelp')}</p>
      {act.isError && <Alert tone="danger">{errorMessage(act.error, t)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" loading={act.isPending && act.variables === 'accept'} disabled={act.isPending} onClick={() => act.mutate('accept')}>{t('chat.accept')}</Button>
        <Button size="sm" variant="secondary" loading={act.isPending && act.variables === 'decline'} disabled={act.isPending} onClick={() => act.mutate('decline')}>{t('chat.decline')}</Button>
        {other && <Button size="sm" variant="danger" loading={act.isPending && act.variables === 'block'} disabled={act.isPending} onClick={() => act.mutate('block')}>{t('chat.block')}</Button>}
      </div>
    </div>
  );
}
