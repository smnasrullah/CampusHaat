import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, ErrorState, Loading, Modal } from '@/components/ui';
import { api, errorMessage, type ChatSettings as Settings } from '@/lib/api';
import { desktopOn, desktopPermission, disableDesktop, enableDesktop } from '@/lib/desktopNotify';

function Switch({ checked, onChange, label, help, busy }: { checked: boolean; onChange: (v: boolean) => void; label: string; help: ReactNode; busy?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" role="switch" checked={checked} disabled={busy} onChange={(e) => onChange(e.target.checked)} aria-describedby={`${id}-help`} className="mt-1 h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" />
      <div className="min-w-0">
        <label htmlFor={id} className="font-medium">{label}</label>
        <p id={`${id}-help`} className="text-xs text-muted-fg">{help}</p>
      </div>
    </div>
  );
}

function DesktopAlerts() {
  const { t } = useTranslation();
  const [on, setOn] = useState(desktopOn());
  const [permission, setPermission] = useState(desktopPermission());
  const turnOn = async () => { setPermission(await enableDesktop()); setOn(desktopOn()); };
  const turnOff = () => { disableDesktop(); setOn(false); };
  return (
    <section className="space-y-2">
      <h3 className="font-medium">{t('chat.desktop')}</h3>
      <p className="text-xs text-muted-fg">{t('chat.desktopHelp')}</p>
      {permission === 'unsupported' ? <p className="text-sm text-muted-fg">{t('chat.desktopUnsupported')}</p>
        : permission === 'denied' ? <p className="text-sm text-muted-fg">{t('chat.desktopDenied')}</p>
          : on ? <Button size="sm" variant="secondary" onClick={turnOff}>{t('chat.desktopTurnOff')}</Button>
            : <Button size="sm" onClick={() => void turnOn()}>{t('chat.desktopTurnOn')}</Button>}
    </section>
  );
}

function Blocked() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['blocks'], queryFn: async () => (await api.get<{ user_id: string; name: string }[]>('/blocks')).data });
  const unblock = useMutation({
    mutationFn: async (id: string) => api.delete(`/blocks/${id}`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['blocks'] }); void qc.invalidateQueries({ queryKey: ['convs'] }); },
  });
  return (
    <section className="space-y-2">
      <h3 className="font-medium">{t('chat.blockedList')}</h3>
      {unblock.isError && <Alert tone="danger">{errorMessage(unblock.error, t)}</Alert>}
      {list.isLoading ? <Loading rows={1} className="h-10" /> : !list.data?.length ? <p className="text-sm text-muted-fg">{t('chat.noBlocked')}</p> : (
        <ul className="divide-y divide-border">
          {list.data.map((b) => (
            <li key={b.user_id} className="flex items-center justify-between gap-2 py-2">
              <span className="truncate">{b.name}</span>
              <Button size="sm" variant="secondary" loading={unblock.isPending && unblock.variables === b.user_id} onClick={() => unblock.mutate(b.user_id)}>{t('chat.unblock')}</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Privacy works both ways: hiding my read receipts / online status / typing / last seen also hides the other person's from me. */
export function ChatSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['chat-settings'], enabled: open, queryFn: async () => (await api.get<Settings>('/me/chat-settings')).data });
  const save = useMutation({
    mutationFn: async (next: Settings) => (await api.put<Settings>('/me/chat-settings', next)).data,
    onSuccess: (data) => { qc.setQueryData(['chat-settings'], data); void qc.invalidateQueries({ queryKey: ['convs'] }); },
  });
  const s = settings.data;
  return (
    <Modal open={open} onClose={onClose} title={t('chat.settingsTitle')}>
      <div className="space-y-6">
        {settings.isError && <ErrorState compact error={settings.error} onRetry={() => void settings.refetch()} />}
        {save.isError && <Alert tone="danger">{errorMessage(save.error, t)}</Alert>}
        {settings.isLoading && <Loading rows={2} className="h-12" />}
        {s && (
          <section className="space-y-4">
            <Switch checked={s.read_receipts} busy={save.isPending} label={t('chat.readReceipts')} help={t('chat.readReceiptsHelp')} onChange={(v) => save.mutate({ ...s, read_receipts: v })} />
            <Switch checked={s.show_online} busy={save.isPending} label={t('chat.showOnline')} help={t('chat.showOnlineHelp')} onChange={(v) => save.mutate({ ...s, show_online: v })} />
            <Switch checked={s.show_typing} busy={save.isPending} label={t('chat.showTyping')} help={t('chat.showTypingHelp')} onChange={(v) => save.mutate({ ...s, show_typing: v })} />
            <Switch checked={s.show_last_seen} busy={save.isPending} label={t('chat.showLastSeen')} help={t('chat.showLastSeenHelp')} onChange={(v) => save.mutate({ ...s, show_last_seen: v })} />
          </section>
        )}
        <DesktopAlerts />
        <Blocked />
      </div>
    </Modal>
  );
}
