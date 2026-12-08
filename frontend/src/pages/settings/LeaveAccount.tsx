/** Deactivate (reversible) or ask the admins to delete. Both need the password and a fresh code. */
import '@/i18n/later';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Field, Input, Modal } from '@/components/ui';
import { StepUpProof, useMyVerification, usableMethods } from '@/components/verification';
import { api, errorCode, errorMessage } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useAuth } from '@/store/auth';

type Way = 'deactivate' | 'delete';

/** The server names what is still open ("orders, money"); each has its own sentence. */
const openBusiness = (error: unknown): string[] => (errorCode(error) === 'account_has_open_business'
  ? ((error as { response: { data: { detail: { message: string } } } }).response.data.detail.message).split(', ')
  : []);

function LeaveForm({ way, onDone }: { way: Way; onDone: () => void }) {
  const { t } = useTranslation();
  const mine = useMyVerification();
  const choices = usableMethods(mine.data);
  const [method, setMethod] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  useEffect(() => { if (!choices.includes(method) && choices.length) setMethod(choices[0]); }, [choices, method]);
  const send = useMutation({
    mutationFn: async () => api.post(way === 'deactivate' ? '/me/deactivate' : '/me/delete-request', { password, proof_method: method, code }),
    onSuccess: () => {
      if (way === 'delete') { toast.success(t('leave.requested')); onDone(); return; }
      useAuth.getState().clear();
      location.href = '/';
    },
    onError: () => setCode(''), // a code works once
  });
  const open = send.isError ? openBusiness(send.error) : [];
  const submit = (e: FormEvent) => { e.preventDefault(); send.mutate(); };
  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted-fg">{t(`leave.${way}Explain`)}</p>
      {send.isError && (
        <Alert tone="danger">
          {errorMessage(send.error, t)}
          {open.length > 0 && <ul className="mt-2 list-disc pl-5">{open.map((x) => <li key={x}>{t(`leave.open.${x}`)}</li>)}</ul>}
        </Alert>
      )}
      <Field label={t('auth.password')}><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      {mine.data && method && <StepUpProof choices={choices} method={method} onMethod={(k) => { setMethod(k); setCode(''); }} code={code} onCode={setCode} disabled={send.isPending} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>{t('common.cancel')}</Button>
        <Button type="submit" variant="danger" loading={send.isPending} disabled={!password || code.length < 6}>{t(`leave.${way}Yes`)}</Button>
      </div>
    </form>
  );
}

export function LeaveAccount() {
  const { t } = useTranslation();
  const [way, setWay] = useState<Way | null>(null);
  return (
    <section className="card space-y-3 p-5" aria-labelledby="leave-h">
      <h2 id="leave-h" className="font-semibold">{t('leave.title')}</h2>
      <p className="text-sm text-muted-fg">{t('leave.intro')}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => setWay('deactivate')}>{t('leave.deactivate')}</Button>
        <Button variant="ghost" className="text-danger" onClick={() => setWay('delete')}>{t('leave.delete')}</Button>
      </div>
      <Modal open={way !== null} onClose={() => setWay(null)} title={t(way === 'delete' ? 'leave.delete' : 'leave.deactivate')}>
        {way && <LeaveForm key={way} way={way} onDone={() => setWay(null)} />}
      </Modal>
    </section>
  );
}
