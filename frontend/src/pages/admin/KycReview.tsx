/** The NID queue as a split view: the queue on the left, the person's form and photos on the right.
 *  Keys (when no field has focus): j / k move through the queue, a asks to approve, r goes to the reason, Esc closes.
 *  The photos come through the authenticated, no-store, audited endpoint as temporary object URLs: never a public URL. */
import '@/i18n/audit';
import '@/i18n/later';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Maximize2, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, EmptyState, ErrorState, Field, Modal, PageHeader, QueryState, Skeleton, Textarea } from '@/components/ui';
import { Chip } from '@/components/ui/Chip';
import { Tabs } from '@/components/ui/Tabs';
import { dateFmt } from '@/i18n';
import { api } from '@/lib/api';
import { useLocalName } from '@/lib/hooks';
import { useIsWide } from '@/lib/useIsWide';
import { ageLabel, ReasonModal, useAct, useAdminList } from './shared';
import { clsx } from 'clsx';

interface KycRow { id: string; user_id: string; full_name: string; name_on_nid: string; submitted_at: string; account_type: string; status?: string; reviewed_at?: string | null }
type View = 'pending' | 'decided';
const TYPES = ['all', 'delivery', 'shop'] as const;
const AGES = { all: 0, day: 24, days3: 72 } as const;
type Age = keyof typeof AGES;
interface AreaName { id: string; name_en: string; name_bn: string | null }
interface NidWarning { kind: 'other_type' | 'rejected_before'; account_type: string; status: string; submitted_at: string; user_id: string; account_status: string }
interface KycFull {
  name_on_nid: string; nid: string; dob: string; status?: string; user: { full_name: string; email: string; phone: string }; files: Record<string, string | null>;
  /** what the account typed at sign-up (delivery: vehicle, address, base area; shop: name, address, area) */
  account?: null | { vehicle?: string; address?: string; base_area?: AreaName | null; shop_name?: string; area?: AreaName | null };
  name_matches?: boolean;
  warnings?: NidWarning[];
}

const ZOOMS = [1, 1.5, 2, 3];

/** A photo from the private endpoint, with zoom buttons; a zoomed photo scrolls inside its frame. */
function ZoomPhoto({ path, alt }: { path: string; alt: string }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [turn, setTurn] = useState(0); // quarter turns: phone photos of an NID often arrive sideways
  useEffect(() => {
    let dead = false, made: string | null = null;
    setUrl(null); setFailed(false); setZoom(0); setTurn(0);
    api.get(path, { responseType: 'blob' }).then((r) => { if (!dead) { made = URL.createObjectURL(r.data as Blob); setUrl(made); } }).catch(() => { if (!dead) setFailed(true); });
    return () => { dead = true; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  if (failed) return <p className="text-xs text-danger">{t('errors.file_not_found')}</p>;
  if (!url) return <Skeleton className="h-40 w-full" />;
  const btn = 'icon-btn !h-9 !w-9 bg-card/90 shadow-[var(--e1)]';
  return (
    <figure className="relative">
      <div className="max-h-[55vh] overflow-auto rounded-ui-md border border-border bg-muted" tabIndex={0} role="group" aria-label={alt}>
        <img src={url} alt={alt} style={{ width: `${ZOOMS[zoom] * 100}%`, maxWidth: 'none', transform: turn ? `rotate(${turn * 90}deg)` : undefined }} className="block" />
      </div>
      <div className="absolute right-2 top-2 flex gap-1" role="group" aria-label={t('admin.zoom')}>
        <button type="button" className={btn} disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom((z) => z + 1)} aria-label={t('admin.zoomIn')}><ZoomIn className="h-4 w-4" aria-hidden /></button>
        <button type="button" className={btn} disabled={zoom === 0} onClick={() => setZoom((z) => z - 1)} aria-label={t('admin.zoomOut')}><ZoomOut className="h-4 w-4" aria-hidden /></button>
        <button type="button" className={btn} onClick={() => setTurn((n) => (n + 1) % 4)} aria-label={t('admin.rotate')}><RotateCw className="h-4 w-4" aria-hidden /></button>
        <button type="button" className={btn} disabled={zoom === 0} onClick={() => setZoom(0)} aria-label={t('admin.zoomFit')}><Maximize2 className="h-4 w-4" aria-hidden /></button>
      </div>
      <figcaption className="mt-1 text-xs text-muted-fg">{alt}</figcaption>
    </figure>
  );
}

/** `why` is the admin's reason for opening a decided NID; pending ones are opened to verify them and need none. */
function Review({ id, why, onDone, approveSignal }: { id: string; why?: string; onDone: () => void; approveSignal: number }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const act = useAct();
  const localName = useLocalName();
  const d = useQuery({ queryKey: ['admin', 'kyc', id, why ?? null], queryFn: async () => (await api.get<KycFull>(`/admin/kyc/${id}`, { params: why ? { reason: why } : undefined })).data, refetchInterval: false });
  useEffect(() => { setReason(''); }, [id]);
  const approve = () => act.mutate({ path: `/admin/kyc/${id}/approve` }, { onSuccess: onDone });
  const first = useRef(approveSignal);
  useEffect(() => { if (approveSignal !== first.current) { first.current = approveSignal; approve(); } }); // eslint-disable-line react-hooks/exhaustive-deps
  const side: Record<string, string> = { front: t('kyc.front'), back: t('kyc.back'), selfie: t('kyc.selfie') };
  if (!d.data) return d.isError ? <ErrorState error={d.error} onRetry={() => void d.refetch()} /> : <Skeleton className="h-64" />;
  const x = d.data;
  const a = x.account ?? {};
  const typed: [string, string | undefined][] = [
    [t('auth.fullName'), x.user.full_name],
    ...(a.shop_name !== undefined ? [[t('admin.kycTyped.shopName'), a.shop_name] as [string, string]] : []),
    ...(a.vehicle !== undefined ? [[t('admin.kycTyped.vehicle'), t(`delivery.vehicles.${a.vehicle}`, { defaultValue: a.vehicle })] as [string, string]] : []),
    [t('admin.kycTyped.address'), a.address],
    [t('admin.kycTyped.area'), localName(a.base_area ?? a.area) || undefined],
    [t('auth.email'), x.user.email], [t('auth.phone'), x.user.phone],
  ];
  const onNid: [string, string][] = [[t('kyc.nameOnNid'), x.name_on_nid], [t('admin.nidNumber'), x.nid], [t('kyc.dob'), x.dob]];
  const column = (title: string, items: [string, string | undefined][]) => (
    <div className="min-w-0 space-y-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-fg">{title}</h3>
      <dl className="space-y-2 text-sm">{items.filter(([, v]) => v).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-muted-fg">{k}</dt><dd className="break-all font-medium">{v}</dd></div>)}</dl>
    </div>
  );
  return (
    <div data-kyc-review className="space-y-4">
      {!!x.warnings?.length && (
        <Alert tone="warn"><p className="font-semibold">{t('admin.nidWarn.title')}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{x.warnings.map((w) => (
            <li key={`${w.user_id}-${w.submitted_at}`}>{t(`admin.nidWarn.${w.kind}`, { type: t(`role.${w.account_type}`), status: t(`admin.kycStatus.${w.status}`, { defaultValue: w.status }), state: t(`account.${w.account_status}`, { defaultValue: w.account_status }), date: dateFmt(w.submitted_at) })}</li>
          ))}</ul>
        </Alert>
      )}
      {x.name_matches === false && <Badge tone="warn">{t('admin.kycTyped.namesDiffer')}</Badge>}
      {/* one column on phones: long email addresses and numbers never run into each other */}
      <div className="grid gap-4 sm:grid-cols-2">{column(t('admin.kycTyped.typed'), typed)}{column(t('admin.kycTyped.onNid'), onNid)}</div>
      <div className="grid gap-3 xl:grid-cols-2">{['front', 'back', 'selfie'].map((k) => x.files[k] && <ZoomPhoto key={`${id}-${k}`} path={x.files[k]!} alt={side[k]} />)}</div>
      {x.status && x.status !== 'submitted' ? (
        // a decided NID is opened to look, not to decide again (the API refuses that too)
        <p className="border-t border-border pt-4"><Badge tone={x.status === 'approved' ? 'success' : 'danger'}>{t(`admin.kycStatus.${x.status}`)}</Badge></p>
      ) : <>
        {act.err && <Alert tone="danger">{act.err}</Alert>}
        <Button loading={act.isPending} onClick={approve}>{t('common.approve')}</Button>
        <div className="space-y-2 border-t border-border pt-4">
          <Field label={t('admin.rejectReason')} hint={t('admin.closedNote')}><Textarea id="kyc-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Button variant="danger" disabled={reason.trim().length < 3} loading={act.isPending} onClick={() => act.mutate({ path: `/admin/kyc/${id}/reject`, body: { reason: reason.trim() } }, { onSuccess: onDone })}>{t('common.reject')}</Button>
        </div>
      </>}
    </div>
  );
}

export function AdminKyc() {
  const { t } = useTranslation();
  const [view, setView] = useState<View>('pending');
  return (
    <div>
      <PageHeader title={t('admin.kycQueue')} />
      <Tabs label={t('admin.kycQueue')} value={view} onChange={(id) => setView(id as View)} className="[&>[role=tabpanel]]:px-0"
        tabs={[
          { id: 'pending', label: t('admin.kycView.pending'), panel: view === 'pending' ? <KycQueue view="pending" /> : null },
          { id: 'decided', label: t('admin.kycView.decided'), panel: view === 'decided' ? <KycQueue view="decided" /> : null },
        ]} />
    </div>
  );
}

/** One view of the queue: filter chips (type, age), the list, and the review beside it on wide screens. */
function KycQueue({ view }: { view: View }) {
  const { t } = useTranslation();
  const wide = useIsWide('(min-width: 1024px)');
  const query = useAdminList<KycRow>('kyc', '/admin/kyc', { view });
  const [type, setType] = useState<(typeof TYPES)[number]>('all');
  const [age, setAge] = useState<Age>('all');
  // filters work on the loaded list: the pending queue is loaded whole, the decided view is its last 200
  const now = Date.now();
  const rows = (query.data ?? []).filter((r) => (type === 'all' || r.account_type === type) && now - Date.parse(r.submitted_at) >= AGES[age] * 3600_000);
  const [sel, setSel] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [signal, setSignal] = useState(0);
  const [modal, setModal] = useState(false);
  // a decided NID opens only with a reason, asked once per row and kept for this visit
  const [whys, setWhys] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState<string | null>(null);
  const needsWhy = (id: string) => view === 'decided' && !whys[id];
  const pick = (id: string) => { if (needsWhy(id)) { setAsking(id); return; } setSel(id); if (!wide) setModal(true); };
  const open = sel && !needsWhy(sel) ? sel : null;
  const index = rows.findIndex((r) => r.id === sel);
  // keep a valid selection on wide screens: the first in the queue, and the next one after a decision
  useEffect(() => { if (wide && view === 'pending' && rows.length && index < 0) setSel(rows[0].id); if (!rows.length) setSel(null); }, [wide, view, rows, index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || el.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]') || !rows.length) return;
      const move = (to: number) => { const r = rows[Math.min(rows.length - 1, Math.max(0, to))]; if (needsWhy(r.id)) { setAsking(r.id); return; } setSel(r.id); document.getElementById(`kyc-${r.id}`)?.scrollIntoView({ block: 'nearest' }); };
      if (e.key === 'j') move(index + 1);
      else if (e.key === 'k') move(index - 1);
      else if (e.key === 'a' && open && view === 'pending') setConfirm(true);
      else if (e.key === 'r' && open && view === 'pending') document.getElementById('kyc-reason')?.focus();
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [rows, index, sel, open, whys, view]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = () => { setModal(false); const next = rows[index + 1] ?? rows[index - 1]; setSel(next?.id ?? null); };
  const current = rows[index];
  return (
    <div>
      {wide && rows.length > 0 && <p className="mb-2 text-sm text-muted-fg">{t('admin.kycKeys')}</p>}
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('admin.kycFilter.type')}>
          {TYPES.map((k) => <Chip key={k} selected={type === k} onClick={() => setType(k)}>{k === 'all' ? t('common.all') : t(`role.${k}`)}</Chip>)}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('admin.kycFilter.age')}>
          {(Object.keys(AGES) as Age[]).map((k) => <Chip key={k} selected={age === k} onClick={() => setAge(k)}>{k === 'all' ? t('common.all') : t(`admin.kycFilter.${k}`)}</Chip>)}
        </div>
      </div>
      <QueryState query={query} isEmpty={(d) => !d.length} loading={<Skeleton className="h-64" />} empty={<EmptyState icon={<BadgeCheck className="h-7 w-7" />} title={t(view === 'pending' ? 'admin.empty.kyc' : 'admin.empty.kycDecided')} />}>
        {() => !rows.length ? <EmptyState title={t('common.noResults')} /> : (
          <div className="grid gap-4 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
            <ul aria-label={t('admin.kycQueue')} className="max-h-[75vh] space-y-1 overflow-y-auto">
              {rows.map((k) => (
                <li key={k.id}>
                  <button type="button" id={`kyc-${k.id}`} aria-pressed={wide ? k.id === sel : undefined}
                    onClick={() => pick(k.id)}
                    className={clsx('card block w-full min-h-16 p-3 text-left', k.id === sel && wide ? 'border-primary ring-2 ring-primary' : 'card-hover')}>
                    <span className="flex items-start justify-between gap-2"><span className="min-w-0 truncate font-semibold">{k.full_name}</span><Badge tone="primary">{t(`role.${k.account_type}`)}</Badge></span>
                    <span className="block truncate text-sm text-muted-fg">{k.name_on_nid}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-fg">{dateFmt(k.submitted_at)}<Badge tone={now - Date.parse(k.submitted_at) >= 72 * 3600_000 && view === 'pending' ? 'warn' : 'muted'}>{ageLabel(k.submitted_at, now)}</Badge>{k.status && k.status !== 'submitted' && <Badge tone={k.status === 'approved' ? 'success' : 'danger'}>{t(`admin.kycStatus.${k.status}`)}</Badge>}</span>
                    {!wide && <span className="mt-1 inline-block text-sm font-medium text-primary">{t('common.view')}</span>}
                  </button>
                </li>
              ))}
            </ul>
            {wide && (
              <section aria-label={t('admin.kycReview')} className="card min-w-0 p-4">
                {open ? <Review id={open} why={whys[open]} onDone={done} approveSignal={signal} /> : <EmptyState title={t('admin.kycPick')} />}
              </section>
            )}
          </div>
        )}
      </QueryState>
      {!wide && modal && open && <Modal open wide onClose={() => setModal(false)} title={t('admin.kycReview')}><Review id={open} why={whys[open]} onDone={done} approveSignal={signal} /></Modal>}
      {asking && (
        <ReasonModal title={t('admin.kycWhy.title')} hint={t('admin.kycWhy.hint')} maxLength={200} submitLabel={t('admin.kycWhy.open')} tone="primary" busy={false} onClose={() => setAsking(null)}
          onSubmit={(why) => { const id = asking; setWhys((w) => ({ ...w, [id]: why })); setAsking(null); setSel(id); if (!wide) setModal(true); }} />
      )}
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t('admin.kycApproveAsk', { name: current?.full_name ?? '' })}>
        <div className="flex gap-2">
          <Button autoFocus onClick={() => { setConfirm(false); setSignal((n) => n + 1); }}>{t('common.approve')}</Button>
          <Button variant="secondary" onClick={() => setConfirm(false)}>{t('common.cancel')}</Button>
        </div>
      </Modal>
    </div>
  );
}
