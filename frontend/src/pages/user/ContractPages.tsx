import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Handshake, MessageSquare, Star } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ConfirmButton, ContractStatusBadge, MilestoneBody, MilestoneCounts, Timeline, Totals } from '@/components/contracts';
import { Alert, Button, EmptyState, ErrorState, Field, Input, LinkButton, Loading, PageHeader, QueryState, Select, Textarea } from '@/components/ui';
import { dateFmt, num, taka } from '@/i18n';
import { api, errorMessage, idem, newIdemKey, type ContractSummary, type ContractWorkspace, type Milestone } from '@/lib/api';
import { useAuth } from '@/store/auth';

const WORK_ACCEPT = '.pdf,.zip,.docx,.xlsx,.pptx,.png,.jpg,.jpeg,.webp,.txt,.md,.csv';
const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function ContractsPage() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me)!;
  const q = useQuery({ queryKey: ['contracts'], queryFn: async () => (await api.get<ContractSummary[]>('/contracts')).data });
  return (
    <div>
      <PageHeader title={t('nav.contracts')} actions={<LinkButton to="/jobs" variant="secondary">{t('nav.jobs')}</LinkButton>} />
      <QueryState query={q} loading={<Loading rows={2} grid="grid gap-4 md:grid-cols-2" className="h-32" />} empty={<EmptyState icon={<Handshake className="h-7 w-7" />} title={t('contract.empty')} hint={t('contract.emptyHint')} action={<LinkButton to="/jobs">{t('nav.jobs')}</LinkButton>} />}>
        {(data) => (
        <div className="grid gap-4 md:grid-cols-2">
          {data.map((c) => (
            <Link key={c.id} to={`/app/contracts/${c.id}`} className="card card-hover block space-y-2 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2"><ContractStatusBadge status={c.status} /><span className="font-bold text-primary">{taka(c.amount)}</span></div>
              <h2 className="break-words text-lg font-semibold">{c.title}</h2>
              <p className="text-sm text-muted-fg">{c.client_id === me.id ? t('contract.freelancerIs', { name: c.freelancer_name }) : t('contract.clientIs', { name: c.client_name })} · {dateFmt(c.created_at)}</p>
              <MilestoneCounts counts={c.milestones} />
            </Link>
          ))}
        </div>
        )}
      </QueryState>
    </div>
  );
}

type Act = (path: string, body?: object | FormData, money?: boolean) => Promise<boolean>;

/** A short reason or note, then the action. */
function NoteAction({ label, field, onSend, busy, variant = 'secondary' }: { label: string; field: string; onSend: (note: string) => Promise<boolean>; busy: boolean; variant?: 'secondary' | 'danger' }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  if (!open) return <Button size="sm" variant={variant} onClick={() => setOpen(true)}>{label}</Button>;
  return (
    <div className="w-full space-y-2">
      <Field label={field}><Textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={variant === 'danger' ? 'danger' : 'primary'} loading={busy} disabled={note.trim().length < 3} onClick={async () => { if (await onSend(note.trim())) { setOpen(false); setNote(''); } }}>{label}</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
      </div>
    </div>
  );
}

function SubmitWork({ id, act, busy }: { id: string; act: Act; busy: boolean }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const problem = files.length > MAX_FILES ? t('errors.too_many_files') : files.some((f) => f.size > MAX_FILE_BYTES) ? t('errors.work_file_too_large') : '';
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const form = new FormData();
    form.append('note', note);
    files.forEach((f) => form.append('files', f));
    if (await act(`milestones/${id}/submit`, form)) { setNote(''); setFiles([]); if (input.current) input.current.value = ''; }
  };
  return (
    <form onSubmit={send} className="space-y-3 border-t border-border pt-3">
      <Field label={t('contract.workNote')}><Textarea rows={3} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Field label={t('contract.files')} hint={t('contract.filesHint')} error={problem}>
        <input ref={input} type="file" multiple accept={WORK_ACCEPT} aria-label={t('contract.files')} className="input text-xs" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
      </Field>
      <Button size="sm" loading={busy} disabled={!!problem || (!note.trim() && !files.length)}>{t('contract.submitWork')}</Button>
    </form>
  );
}

function RecordPayment({ m, act, busy }: { m: Milestone; act: Act; busy: boolean }) {
  const { t } = useTranslation();
  const [method, setMethod] = useState('bkash');
  const [trx, setTrx] = useState('');
  const needsTrx = method === 'bkash' || method === 'nagad';
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <Alert tone="primary">{t('contract.payHelp', { amount: taka(m.amount) })}</Alert>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('order.method')}><Select value={method} onChange={(e) => setMethod(e.target.value)}>{['bkash', 'nagad', 'bank', 'cash'].map((x) => <option key={x} value={x}>{t(`contract.method.${x}`)}</option>)}</Select></Field>
        <Field label={t('order.trxId')} hint={needsTrx ? undefined : t('common.optional')}><Input maxLength={40} value={trx} onChange={(e) => setTrx(e.target.value.replace(/[^A-Za-z0-9-]/g, ''))} /></Field>
      </div>
      <Button size="sm" loading={busy} disabled={needsTrx && !trx} onClick={() => void act(`milestones/${m.id}/pay`, { method, trx_id: trx || null }, true)}>{t('contract.markPaid')}</Button>
    </div>
  );
}

function MilestoneCard({ w, m, act, busy }: { w: ContractWorkspace; m: Milestone; act: Act; busy: boolean }) {
  const { t } = useTranslation();
  const active = w.status === 'active';
  const payable = w.status !== 'disputed'; // approved work stays payable after the contract ended
  const client = w.my_role === 'client';
  const at = (action: string) => `milestones/${m.id}/${action}`;
  return (
    <li className="card space-y-3 p-4 sm:p-5">
      <MilestoneBody m={m} base={`/contracts/${w.id}`} />
      {active && m.status === 'proposed' && (
        <div className="flex flex-wrap items-center gap-2">
          {m.proposed_by !== w.my_role ? <Button size="sm" loading={busy} onClick={() => void act(at('accept'))}>{t('contract.agree')}</Button> : <span className="text-sm text-muted-fg">{t('contract.waitingAgreement')}</span>}
          <Button size="sm" variant="ghost" onClick={() => void act(at('cancel'))}>{t(m.proposed_by === w.my_role ? 'contract.takeBack' : 'contract.decline')}</Button>
        </div>
      )}
      {active && !client && (m.status === 'pending' || m.status === 'revision_requested') && (
        <>
          <SubmitWork id={m.id} act={act} busy={busy} />
          <ConfirmButton variant="secondary" label={t('contract.giveUp')} onConfirm={() => void act(at('cancel'))} />
        </>
      )}
      {active && client && m.status === 'submitted' && (
        <div className="flex flex-wrap items-start gap-2">
          <ConfirmButton label={t('contract.approve')} loading={busy} onConfirm={() => void act(at('approve'))} />
          <NoteAction label={t('contract.requestRevision')} field={t('contract.revisionNote')} busy={busy} onSend={(reason) => act(at('revision'), { reason })} />
        </div>
      )}
      {payable && client && m.status === 'approved' && <RecordPayment m={m} act={act} busy={busy} />}
      {payable && !client && m.status === 'approved' && <p className="text-sm text-muted-fg">{t('contract.waitingPayment')}</p>}
      {payable && !client && m.status === 'paid' && !m.payment_confirmed_at && (
        <div className="flex flex-wrap items-start gap-2">
          <ConfirmButton label={t('contract.confirmReceived')} loading={busy} onConfirm={() => void act(at('confirm-payment'))} />
          <NoteAction variant="danger" label={t('contract.notReceived')} field={t('contract.notReceivedNote')} busy={busy} onSend={(reason) => act(at('payment-not-received'), { reason })} />
        </div>
      )}
    </li>
  );
}

function NewMilestone({ act, busy }: { act: Act; busy: boolean }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ title: '', description: '', amount: '', due: '' });
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const body = { title: f.title.trim(), description: f.description.trim() || null, amount: f.amount, due_date: f.due ? new Date(`${f.due}T23:59:00`).toISOString() : null };
    if (await act('milestones', body)) setF({ title: '', description: '', amount: '', due: '' });
  };
  return (
    <form onSubmit={send} className="card space-y-3 p-4 sm:p-5">
      <div><h2 className="font-semibold">{t('contract.newMilestone')}</h2><p className="text-sm text-muted-fg">{t('contract.newMilestoneHint')}</p></div>
      <Field label={t('listing.title')}><Input maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label={t('listing.description')} hint={t('common.optional')}><Textarea rows={2} maxLength={4000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`${t('common.amount')} (৳)`}><Input type="number" min={1} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label={t('jobs.deadline')} hint={t('common.optional')}><Input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
      </div>
      <Button size="sm" loading={busy} disabled={f.title.trim().length < 3 || !(Number(f.amount) > 0)}>{t('contract.propose')}</Button>
    </form>
  );
}

function Reviews({ w, onDone }: { w: ContractWorkspace; onDone: () => void }) {
  const { t } = useTranslation();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const send = useMutation({ mutationFn: async () => api.post('/reviews', { context: 'contract', context_id: w.id, rating, comment: comment.trim() || null }), onSuccess: onDone });
  const mine = w.reviews.some((r) => r.mine);
  const other = w.my_role === 'client' ? w.freelancer_name : w.client_name;
  return (
    <div className="card space-y-4 p-4 sm:p-5" data-section="reviews">
      <h2 className="font-semibold">{t('contract.reviews')}</h2>
      {w.reviews.map((r, i) => (
        <div key={i} className="text-sm">
          <p className="font-medium">{r.reviewer_name} · <span aria-label={t('contract.rating', { n: num(r.rating) })}>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span></p>
          {r.comment && <p className="whitespace-pre-line break-words text-muted-fg">{r.comment}</p>}
        </div>
      ))}
      {!mine && (
        <div className="space-y-3 border-t border-border pt-3">
          <p className="text-sm">{t('contract.reviewAsk', { name: other })}</p>
          {send.isError && <Alert tone="danger">{errorMessage(send.error, t)}</Alert>}
          <div className="flex gap-1" role="radiogroup" aria-label={t('contract.reviews')}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={t('contract.rating', { n: num(n) })} className="icon-btn" onClick={() => setRating(n)}>
                <Star className={n <= rating ? 'h-6 w-6 fill-rating text-rating' : 'h-6 w-6 text-muted-fg'} aria-hidden />
              </button>
            ))}
          </div>
          <Field label={t('contract.comment')} hint={t('common.optional')}><Textarea rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
          <Button size="sm" loading={send.isPending} onClick={() => send.mutate()}>{t('contract.sendReview')}</Button>
        </div>
      )}
    </div>
  );
}

export function ContractPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const key = ['contract', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await api.get<ContractWorkspace>(`/contracts/${id}`)).data, refetchInterval: 30_000 });
  // one Idempotency-Key per payment, reused on retry and dropped once it succeeded
  const idemKeys = useRef<Record<string, string>>({});
  const m = useMutation({
    mutationFn: async ({ path, body, money }: { path: string; body?: object; money?: boolean }) => {
      const config = { ...(money ? idem((idemKeys.current[path] ??= newIdemKey())) : {}), ...(body instanceof FormData ? { timeout: 180_000 } : {}) };
      return (await api.post<ContractWorkspace>(`/contracts/${id}/${path}`, body, config)).data;
    },
    onSuccess: (data, v) => { delete idemKeys.current[v.path]; setErr(''); qc.setQueryData(key, data); qc.invalidateQueries({ queryKey: ['contracts'] }); },
    onError: (e) => { setErr(errorMessage(e, t)); qc.invalidateQueries({ queryKey: key }); },
  });
  const act: Act = (path, body, money) => m.mutateAsync({ path, body, money }).then(() => true, () => false);
  if (!q.data) return q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : <Loading rows={3} className="h-32" />;
  const w = q.data;
  const busy = m.isPending;
  return (
    <div>
      <PageHeader
        title={w.title}
        sub={w.my_role === 'client' ? t('contract.freelancerIs', { name: w.freelancer_name }) : t('contract.clientIs', { name: w.client_name })}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ContractStatusBadge status={w.status} />
            {w.conversation_id && <LinkButton to={`/app/messages?c=${w.conversation_id}`} size="sm" variant="secondary"><MessageSquare className="h-4 w-4" aria-hidden />{t('contract.chat')}</LinkButton>}
            <LinkButton to={`/jobs/${w.posting_id}`} size="sm" variant="ghost">{t('contract.viewPost')}</LinkButton>
          </div>
        }
      />
      <div className="space-y-4">
        {err && <Alert tone="danger">{err}</Alert>}
        {w.status === 'disputed' && w.dispute && (
          <Alert tone="danger" action={w.dispute.mine ? <ConfirmButton variant="secondary" label={t('contract.withdrawDispute')} onConfirm={() => void act('dispute/withdraw')} /> : undefined}>
            <p className="font-semibold">{t('contract.disputedBanner')}</p>
            <p className="whitespace-pre-line break-words">{w.dispute.reason}</p>
          </Alert>
        )}
        {w.dispute?.resolution_note && w.status !== 'disputed' && <Alert tone="primary"><b>{t('contract.adminNote')}:</b> {w.dispute.resolution_note}</Alert>}
        <Totals w={w} />
        <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr] lg:items-start">
          <div className="space-y-4">
            <h2 className="text-lg font-semibold">{t('contract.milestones')}</h2>
            {w.milestone_list.length ? <ul className="space-y-4">{w.milestone_list.map((x) => <MilestoneCard key={x.id} w={w} m={x} act={act} busy={busy} />)}</ul> : <p className="text-sm text-muted-fg">{t('contract.noMilestones')}</p>}
            {w.status === 'active' && <NewMilestone act={act} busy={busy} />}
          </div>
          <div className="space-y-4">
            {w.status === 'completed' && <Reviews w={w} onDone={() => qc.invalidateQueries({ queryKey: key })} />}
            {w.status === 'active' && (
              <div className="card space-y-3 p-4 sm:p-5">
                <h2 className="font-semibold">{t('contract.finish')}</h2>
                <p className="text-sm text-muted-fg">{t(w.my_role === 'client' ? 'contract.closeHint' : 'contract.closeHintFreelancer')}</p>
                <div className="flex flex-wrap items-start gap-2">
                  {w.can_close && <ConfirmButton label={t('contract.close')} loading={busy} onConfirm={() => void act('close')} />}
                  {w.can_cancel && <NoteAction variant="danger" label={t('contract.cancelContract')} field={t('common.reason')} busy={busy} onSend={(reason) => act('cancel', { reason })} />}
                  <NoteAction label={t('contract.dispute')} field={t('contract.disputeReason')} busy={busy} onSend={(reason) => act('dispute', { reason })} />
                </div>
              </div>
            )}
            <Timeline w={w} />
          </div>
        </div>
      </div>
    </div>
  );
}
