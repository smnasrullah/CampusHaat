/** My profile photo: pick, replace or remove. The server strips EXIF and re-encodes it. */
import '@/i18n/later';
import { useMutation } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@/components/ui';
import { Avatar } from '@/components/ui/Avatar';
import { api, errorMessage } from '@/lib/api';
import { loadMe } from '@/lib/session';
import { useAuth } from '@/store/auth';

export function ProfilePhoto() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me)!;
  const input = useId();
  const upload = useMutation({
    mutationFn: async (file: File) => { const body = new FormData(); body.append('file', file); await api.put('/me/avatar', body); await loadMe(); },
  });
  const remove = useMutation({ mutationFn: async () => { await api.delete('/me/avatar'); await loadMe(); } });
  const failed = upload.error ?? remove.error;
  const url = me.profile?.avatar_url;
  return (
    <div className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={me.full_name} src={url} size={56} />
        <div className="min-w-0">
          <p className="font-semibold">{t('profile.photo')}</p>
          <p id={`${input}-hint`} className="text-xs text-muted-fg">{t('profile.photoHint')}</p>
        </div>
      </div>
      {failed && <Alert tone="danger">{errorMessage(failed, t)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <label htmlFor={input} className="btn btn-secondary btn-md cursor-pointer focus-within:ring-2 focus-within:ring-primary">
          {t(upload.isPending ? 'common.loading' : url ? 'profile.photoChange' : 'profile.photoAdd')}
          <input id={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-describedby={`${input}-hint`} disabled={upload.isPending}
            onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload.mutate(file); }} />
        </label>
        {url && <Button variant="ghost" loading={remove.isPending} onClick={() => remove.mutate()}>{t('profile.photoRemove')}</Button>}
      </div>
    </div>
  );
}
