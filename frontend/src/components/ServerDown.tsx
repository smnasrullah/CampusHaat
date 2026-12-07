/** The whole-page answer to "nothing loads": the server is not there, what to check, and Retry. The page stays mounted
 *  underneath, so nothing typed into it is lost. */
import { useQueryClient } from '@tanstack/react-query';
import { ServerOff } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui';
import { serverStatus } from '@/lib/serverStatus';
import { bootstrapSession } from '@/lib/session';
import { useAuth } from '@/store/auth';

export function ServerDown() {
  const down = useSyncExternalStore(serverStatus.subscribe, serverStatus.isDown);
  return down ? <Screen /> : null;
}

function Screen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal(); // top layer: above any dialog already open
  }, []);

  const retry = async () => {
    setBusy(true);
    setFailed(false);
    if (await serverStatus.retry()) {
      if (!useAuth.getState().ready) await bootstrapSession();
      await qc.invalidateQueries();
    } else {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby="server-down-title"
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto bg-bg p-0 text-fg"
      onCancel={(e) => e.preventDefault()} // Esc would only reveal a page that cannot work
      onClose={() => ref.current?.showModal()}
    >
      <div className="mx-auto flex min-h-full max-w-md flex-col items-center justify-center gap-4 px-6 py-10 text-center">
        <ServerOff className="h-10 w-10 text-danger" aria-hidden />
        <h1 id="server-down-title" className="text-2xl font-bold">{t('server.title')}</h1>
        <p className="text-muted-fg">{t('server.body')}</p>
        <div className="card w-full px-5 py-4 text-left text-sm">
          <h2 className="mb-2 font-semibold">{t('server.checkTitle')}</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t('server.checkInternet')}</li>
            <li>{t('server.checkWait')}</li>
            {import.meta.env.DEV && <li>{t('server.checkDev', { doctor: 'make doctor', dev: 'make dev' })}</li>}
          </ul>
        </div>
        <Button type="button" loading={busy} onClick={() => void retry()}>{t('common.retry')}</Button>
        <p role="status" className="min-h-5 text-sm text-muted-fg">{failed ? t('server.stillDown') : ''}</p>
      </div>
    </dialog>
  );
}
