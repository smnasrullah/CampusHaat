import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Field, Input, Loading, Modal, Select } from '@/components/ui';
import { api, errorMessage, type Conversation, type Person } from '@/lib/api';

type Filter = '' | 'user' | 'shop';

/** Find a person by name and start a chat. A chat with a stranger begins as a message request. */
export function PeopleSearch({ open, onClose, onOpen }: { open: boolean; onClose: () => void; onOpen: (conversationId: string) => void }) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onClose} title={t('chat.findPeople')}>
      {open && <PeopleFinder onOpen={(id) => { onClose(); onOpen(id); }} />}
    </Modal>
  );
}

/** The search itself: in the dialog above and inline in the quick messenger. */
export function PeopleFinder({ onOpen, compact = false }: { onOpen: (conversationId: string) => void; compact?: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [type, setType] = useState<Filter>('');
  const [dq, setDq] = useState('');
  useEffect(() => { const id = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(id); }, [q]);
  const enough = dq.length >= 2;
  const people = useQuery({
    queryKey: ['people', dq, type],
    enabled: enough,
    queryFn: async () => (await api.get<Person[]>('/people', { params: { q: dq, type: type || undefined } })).data,
  });
  const start = useMutation({
    mutationFn: async (id: string) => (await api.post<Conversation>('/conversations', { other_user_id: id })).data,
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['convs'] }); onOpen(c.id); },
  });
  return (
      <div className="space-y-4">
        <div className={compact ? 'grid gap-3' : 'grid gap-3 sm:grid-cols-[1fr_auto]'}>
          <Field label={t('chat.searchName')} hint={enough ? undefined : t('chat.minChars')}><Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} placeholder={t('chat.searchNamePlaceholder')} /></Field>
          <Field label={t('chat.accountType')}>
            <Select value={type} onChange={(e) => setType(e.target.value as Filter)}>
              <option value="">{t('chat.typeAll')}</option>
              <option value="user">{t('role.user')}</option>
              <option value="shop">{t('role.shop')}</option>
            </Select>
          </Field>
        </div>
        {start.isError && <Alert tone="danger">{errorMessage(start.error, t)}</Alert>}
        {people.isError && <Alert tone="danger">{errorMessage(people.error, t)}</Alert>}
        <div aria-live="polite">
          {enough && people.isLoading && <Loading rows={3} className="h-12" />}
          {enough && people.data && !people.data.length && <p className="py-4 text-center text-sm text-muted-fg">{t('chat.noPeople')}</p>}
        </div>
        {!!people.data?.length && enough && (
          <ul className={compact ? 'divide-y divide-border' : 'max-h-[50dvh] divide-y divide-border overflow-y-auto'}>
            {people.data.map((p) => (
              <li key={p.id}>
                <button type="button" disabled={start.isPending} onClick={() => start.mutate(p.id)} className="flex w-full items-center justify-between gap-3 px-1 py-3 text-left hover:bg-muted focus-visible:bg-muted disabled:opacity-60">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.name}</span>
                    {p.institution && <span className="block truncate text-xs text-muted-fg">{p.institution}</span>}
                  </span>
                  <Badge>{t(`role.${p.account_type}`)}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-fg">{t('chat.requestExplain')}</p>
      </div>
  );
}
