import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, ErrorState, Loading, Textarea } from '@/components/ui';
import { dateFmt } from '@/i18n';
import { api, errorMessage } from '@/lib/api';

interface Note { id: string; author_id: string; author_name: string; body: string; created_at: string }

/** Admins' internal notes on a support chat. Loaded only when opened: every read is audited by the API. */
export function SupportNotes({ conversationId }: { conversationId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const key = ['admin', 'support', 'notes', conversationId];
  const notes = useQuery({ queryKey: key, enabled: open, queryFn: async () => (await api.get<Note[]>(`/admin/support/${conversationId}/notes`)).data });
  const add = useMutation({
    mutationFn: async (body: string) => (await api.post<Note>(`/admin/support/${conversationId}/notes`, { body })).data,
    onSuccess: (n) => { setText(''); qc.setQueryData<Note[]>(key, (xs) => [...(xs ?? []), n]); },
  });
  return (
    <details className="border-b border-border bg-warn/10 px-3 py-2 text-sm" aria-label={t('admin.support.notes.title')} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="flex cursor-pointer items-center gap-2 font-medium"><Lock className="h-4 w-4" aria-hidden />{t('admin.support.notes.title')}{notes.data ? ` (${notes.data.length})` : ''}</summary>
      <div className="mt-2 space-y-2">
        <p className="text-xs text-muted-fg">{t('admin.support.notes.onlyAdmins')}</p>
        {notes.isError ? <ErrorState compact error={notes.error} onRetry={() => void notes.refetch()} />
          : notes.isLoading ? <Loading rows={2} className="h-8" />
            : (
              <ul className="max-h-48 space-y-2 overflow-y-auto">
                {(notes.data ?? []).map((n) => (
                  <li key={n.id} className="rounded-ui-md bg-card p-2">
                    <p className="whitespace-pre-wrap break-words">{n.body}</p>
                    <p className="mt-1 text-xs text-muted-fg">{n.author_name} · {dateFmt(n.created_at)}</p>
                  </li>
                ))}
              </ul>
            )}
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) add.mutate(text.trim()); }}>
          <Textarea rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} aria-label={t('admin.support.notes.new')} placeholder={t('admin.support.notes.new')} />
          {add.isError && <Alert tone="danger">{errorMessage(add.error, t)}</Alert>}
          <Button size="sm" variant="secondary" disabled={!text.trim()} loading={add.isPending}>{t('admin.support.notes.add')}</Button>
        </form>
      </div>
    </details>
  );
}
