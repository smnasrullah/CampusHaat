import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Modal } from '@/components/ui';
import { api, errorMessage, type Conversation } from '@/lib/api';
import { useAuth } from '@/store/auth';

/** The people of a chat: block / unblock and report a person. */
export function PeopleDialog({ conv, open, onClose, onReport }: { conv: Conversation; open: boolean; onClose: () => void; onReport: (userId: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const meId = useAuth((s) => s.me?.id);
  const toggle = useMutation({
    mutationFn: async ({ id, blocked }: { id: string; blocked: boolean }) => (blocked ? api.delete(`/blocks/${id}`) : api.post('/blocks', { user_id: id })),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['convs'] }); void qc.invalidateQueries({ queryKey: ['blocks'] }); },
  });
  return (
    <Modal open={open} onClose={onClose} title={t('chat.people')}>
      <div className="space-y-4">
        {toggle.isError && <Alert tone="danger">{errorMessage(toggle.error, t)}</Alert>}
        <ul className="divide-y divide-border">
          {conv.participants.filter((p) => p.id !== meId).map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium">{p.name}</span>
                <Badge>{t(`role.${p.account_type}`)}</Badge>
                {p.blocked_by_me && <Badge tone="danger">{t('chat.blockedBadge')}</Badge>}
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => onReport(p.id)}>{t('chat.reportUser')}</Button>
                <Button size="sm" variant={p.blocked_by_me ? 'secondary' : 'danger'} loading={toggle.isPending && toggle.variables?.id === p.id} onClick={() => toggle.mutate({ id: p.id, blocked: p.blocked_by_me })}>{t(p.blocked_by_me ? 'chat.unblock' : 'chat.block')}</Button>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-fg">{t('chat.blockHelp')}</p>
      </div>
    </Modal>
  );
}
