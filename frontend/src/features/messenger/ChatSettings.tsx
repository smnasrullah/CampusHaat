import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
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

export function BlockedPeople() {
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

/** Privacy works both ways: hiding my read receipts / online status / typing / last seen also hides the other person's
 *  from me. Shown on Settings → Privacy. */
export function ChatPrivacy() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['chat-settings'], queryFn: async () => (await api.get<Settings>('/me/chat-settings')).data });
  const save = useMutation({
    mutationFn: async (change: Partial<Settings>) => (await api.put<Settings>('/me/chat-settings', change)).data,
    onSuccess: (data) => { qc.setQueryData(['chat-settings'], data); void qc.invalidateQueries({ queryKey: ['convs'] }); },
  });
  const s = settings.data;
  return (
    <section className="space-y-4" aria-labelledby="chat-privacy">
      <h3 id="chat-privacy" className="font-medium">{t('settings.chatPrivacy')}</h3>
      {settings.isError && <ErrorState compact error={settings.error} onRetry={() => void settings.refetch()} />}
      {save.isError && <Alert tone="danger">{errorMessage(save.error, t)}</Alert>}
      {settings.isLoading && <Loading rows={2} className="h-12" />}
      {s && (
        <>
          <Switch checked={s.read_receipts} busy={save.isPending} label={t('chat.readReceipts')} help={t('chat.readReceiptsHelp')} onChange={(v) => save.mutate({ read_receipts: v })} />
          <Switch checked={s.show_online} busy={save.isPending} label={t('chat.showOnline')} help={t('chat.showOnlineHelp')} onChange={(v) => save.mutate({ show_online: v })} />
          <Switch checked={s.show_typing} busy={save.isPending} label={t('chat.showTyping')} help={t('chat.showTypingHelp')} onChange={(v) => save.mutate({ show_typing: v })} />
          <Switch checked={s.show_last_seen} busy={save.isPending} label={t('chat.showLastSeen')} help={t('chat.showLastSeenHelp')} onChange={(v) => save.mutate({ show_last_seen: v })} />
        </>
      )}
    </section>
  );
}

/** The messenger's own settings: desktop alerts here; privacy and blocked people live on Settings → Privacy. */
export function ChatSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onClose} title={t('chat.settingsTitle')}>
      <div className="space-y-6">
        <DesktopAlerts />
        <section className="space-y-1">
          <h3 className="font-medium">{t('settings.chatPrivacy')}</h3>
          <p className="text-xs text-muted-fg">{t('settings.privacyMoved')}</p>
          <Link to="/app/settings/privacy" onClick={onClose} className="link inline-block py-1 text-sm">{t('settings.openPrivacy')}</Link>
        </section>
      </div>
    </Modal>
  );
}
