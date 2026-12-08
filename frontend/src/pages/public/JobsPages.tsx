import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Briefcase, Lock, School } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { GateCard } from '@/components/guest';
import { Chip, InviteField, PostStatusBadge, SkillInput } from '@/components/jobs';
import { ConfirmButton, ContractStatusBadge, MilestoneCounts } from '@/components/contracts';
import { Alert, Badge, Button, EmptyState, ErrorState, Field, Input, LinkButton, Loading, PageHeader, QueryState, Select, Textarea } from '@/components/ui';
import { DraftNote } from '@/components/DraftNote';
import { readDraft, saveDraft } from '@/lib/drafts';
import { api, errorMessage, type ContractSummary, type Invite, type InviteBody, type MyPosting, type Page, type Posting, type PostingDetail, type Proposal, type SavedSearch } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { usePageMeta } from '@/lib/meta';
import { dateFmt, num, rating, taka } from '@/i18n';
import { GuestBoard, GuestJob } from './GuestJobs';
import { budget, JobFilterFields, NO_FILTERS, type Filters } from './jobParts';
import { Pager } from './PublicPages';
import { isMember, useAuth } from '@/store/auth';

export function JobCard({ p }: { p: Posting & Partial<MyPosting> }) {
  const { t } = useTranslation();
  return (
    <Link to={`/jobs/${p.id}`} className="card card-hover block space-y-2 p-5">
      <div className="flex flex-wrap items-center gap-2"><Badge tone="primary">{t(`jobs.type.${p.post_type}`)}</Badge>{p.visibility === 'university' && <Badge tone="warn"><School className="mr-1 h-3 w-3" aria-hidden />{t('jobs.visibilities.university')}</Badge>}{p.visibility === 'private' && <Badge tone="danger"><Lock className="mr-1 h-3 w-3" aria-hidden />{t('jobs.visibilities.private')}</Badge>}</div>
      <h2 className="break-words text-lg font-semibold">{p.title}</h2>
      <p className="line-clamp-2 text-sm text-muted-fg">{p.description}</p>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm"><span className="font-bold text-primary">{budget(p)}</span><span className="text-xs text-muted-fg">{dateFmt(p.created_at)}</span></div>
      {p.proposals !== undefined && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-sm">
          <span>{t('jobs.proposalCount', { n: num(p.proposals) })}</span>
          {!!p.new_proposals && <Badge tone="warn">{t('jobs.newProposals', { n: num(p.new_proposals) })}</Badge>}
          <PostStatusBadge status={p.status} />
        </div>
      )}
    </Link>
  );
}

function SavedSearches({ filters, onApply }: { filters: Filters; onApply: (f: Filters) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const list = useQuery({ queryKey: ['saved-searches'], queryFn: async () => (await api.get<SavedSearch[]>('/saved-searches')).data });
  const refresh = () => qc.invalidateQueries({ queryKey: ['saved-searches'] });
  const save = useMutation({
    mutationFn: async () => api.post('/saved-searches', { name: name.trim(), filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) }),
    onSuccess: () => { setName(''); refresh(); },
  });
  const drop = useMutation({ mutationFn: async (id: string) => api.delete(`/saved-searches/${id}`), onSuccess: refresh });
  const apply = (s: SavedSearch) => onApply({ ...NO_FILTERS, ...Object.fromEntries(Object.entries(s.filters).filter(([, v]) => v !== null).map(([k, v]) => [k, String(v)])) });
  const failed = save.error ?? drop.error;
  return (
    <div className="card mb-5 space-y-3 p-4">
      <h2 className="text-sm font-semibold">{t('jobs.saved.title')}</h2>
      {failed && <Alert tone="danger">{errorMessage(failed, t)}</Alert>}
      {list.data?.length ? (
        <ul className="flex flex-wrap gap-2">
          {list.data.map((s) => (
            <li key={s.id} className="flex items-center gap-1">
              <Button size="sm" variant="secondary" onClick={() => apply(s)}>{s.name}</Button>
              <button type="button" className="grid h-8 w-8 place-items-center rounded-lg text-muted-fg hover:bg-muted" aria-label={`${t('common.remove')}: ${s.name}`} onClick={() => drop.mutate(s.id)}>×</button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-fg">{t('jobs.saved.empty')}</p>}
      <form className="flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save.mutate(); }}>
        <Input aria-label={t('jobs.saved.name')} placeholder={t('jobs.saved.name')} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <Button variant="secondary" loading={save.isPending} disabled={!name.trim()}>{t('jobs.saved.save')}</Button>
      </form>
    </div>
  );
}

export function JobsBoard() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const ready = useAuth((s) => s.ready);
  usePageMeta({ title: t('jobs.title'), description: t('home.jobsSub') });
  if (!ready) return <Loading rows={4} grid="grid gap-4 md:grid-cols-2" className="h-36" />;
  return me ? <MemberBoard viewer={me.id} verified={isMember(me)} /> : <GuestBoard />;
}

/** Signed in. Until the NID is verified: public posts to read, nothing to save and no invitations. */
function MemberBoard({ viewer, verified }: { viewer: string; verified: boolean }) {
  const { t } = useTranslation();
  const [f, setF] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [invited, setInvited] = useState(false);
  const set = (k: keyof Filters, v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const q = useDebounced(f.q);
  const sorts = [...(q ? ['relevance'] : []), 'newest', 'deadline', 'budget_high', 'budget_low'];
  const sort = sorts.includes(f.sort) ? f.sort : sorts[0];
  const params = { ...Object.fromEntries(Object.entries({ ...f, q, sort }).filter(([, v]) => v)), page, ...(invited ? { invited: true } : {}) };
  const query = useQuery({ queryKey: ['postings', params, viewer], placeholderData: (p) => p, queryFn: async () => (await api.get<Page<Posting>>('/postings', { params })).data });
  const { data } = query;
  const clear = () => { setF(NO_FILTERS); setPage(1); };
  return (
    <div>
      <PageHeader title={t('jobs.title')} actions={<LinkButton to="/app/posts/new">{t('nav.postJob')}</LinkButton>} />
      {verified && (
        <div className="mb-4 flex flex-wrap gap-2">
          {[false, true].map((v) => <Button key={String(v)} size="sm" variant={invited === v ? 'primary' : 'secondary'} aria-pressed={invited === v} onClick={() => { setInvited(v); setPage(1); }}>{t(v ? 'jobs.invitations' : 'jobs.allPosts')}</Button>)}
        </div>
      )}
      <div className="card mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <JobFilterFields f={f} set={set} sort={sort} sorts={sorts} clear={clear} district />
      </div>
      {verified && <SavedSearches filters={f} onApply={(next) => { setF(next); setPage(1); }} />}
      {data && <p className="mb-3 text-sm text-muted-fg">{t('listing.results', { n: num(data.total) })}</p>}
      <QueryState query={query} isEmpty={(d) => !d.items.length} loading={<Loading rows={4} grid="grid gap-4 md:grid-cols-2" className="h-36" />}
        empty={<EmptyState icon={<Briefcase className="h-7 w-7" />} title={t('jobs.empty')} action={<div className="flex flex-wrap justify-center gap-2"><Button variant="secondary" onClick={clear}>{t('listing.clear')}</Button><LinkButton to="/app/posts/new">{t('nav.postJob')}</LinkButton></div>} />}>
        {(d) => <div className="grid gap-4 md:grid-cols-2">{d.items.map((p) => <JobCard key={p.id} p={p} />)}</div>}
      </QueryState>
      {data && <Pager page={page} total={data.total} size={data.page_size} onPage={setPage} />}
    </div>
  );
}

const emptyProposal = { cover_letter: '', bid_amount: '', eta_days: '3' };

/** The visitor's side of a post: send a proposal, or edit / withdraw the one already sent. */
function ApplyPanel({ p, refresh, done, setDone }: { p: PostingDetail; refresh: () => void; done: boolean; setDone: (v: boolean) => void }) {
  const { t } = useTranslation();
  const mine = p.my_proposal;
  const sent = !!mine && mine.status !== 'withdrawn';
  const editable = !!mine && p.status === 'open' && ['submitted', 'shortlisted'].includes(mine.status);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState(mine ? { cover_letter: mine.cover_letter, bid_amount: mine.bid_amount, eta_days: String(mine.eta_days) } : emptyProposal);
  const save = useMutation({
    mutationFn: async () => {
      const body = { ...f, eta_days: Number(f.eta_days) };
      return editing && mine ? api.patch(`/proposals/${mine.id}`, body) : api.post(`/postings/${p.id}/proposals`, body);
    },
    onSuccess: () => { setEditing(false); setDone(true); refresh(); },
  });
  const withdraw = useMutation({ mutationFn: async () => api.post(`/proposals/${mine!.id}/withdraw`), onSuccess: () => { setDone(false); setEditing(false); refresh(); } });
  const failed = save.error ?? withdraw.error;
  const showForm = editing || (!sent && p.status === 'open');
  if (!sent && p.status !== 'open') return null;
  return (
    <div className="card h-fit space-y-4 p-5">
      <h2 className="font-semibold">{sent ? t('jobs.myProposal') : t('jobs.apply')}</h2>
      {p.invited_me && !sent && <Alert tone="primary">{t('jobs.youAreInvited')}</Alert>}
      {failed && <Alert tone="danger">{errorMessage(failed, t)}</Alert>}
      {done && !editing && <Alert tone="success">{t('jobs.proposalSaved')}</Alert>}
      {sent && !editing && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><b>{taka(mine!.bid_amount)} · {t('jobs.days', { n: num(mine!.eta_days) })}</b><Badge>{t(`jobs.proposalStatus.${mine!.status}`)}</Badge></div>
          <p className="whitespace-pre-line break-words text-sm">{mine!.cover_letter}</p>
          <div className="flex flex-wrap gap-2">
            {mine!.contract_id && <LinkButton to={`/app/contracts/${mine!.contract_id}`} size="sm">{t('jobs.openContract')}</LinkButton>}
            {editable && <Button size="sm" variant="secondary" onClick={() => { setDone(false); setEditing(true); setF({ cover_letter: mine!.cover_letter, bid_amount: mine!.bid_amount, eta_days: String(mine!.eta_days) }); }}>{t('common.edit')}</Button>}
            {editable && <ConfirmButton variant="danger" label={t('jobs.withdraw')} loading={withdraw.isPending} onConfirm={() => withdraw.mutate()} />}
          </div>
        </div>
      )}
      {showForm && (
        <div className="space-y-4">
          <Field label={t('jobs.cover')} hint={t('jobs.coverHint')}><Textarea maxLength={5000} value={f.cover_letter} onChange={(e) => setF({ ...f, cover_letter: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label={t('jobs.bid')}><Input type="number" min={1} value={f.bid_amount} onChange={(e) => setF({ ...f, bid_amount: e.target.value })} /></Field><Field label={t('jobs.etaDays')}><Input type="number" min={1} max={365} value={f.eta_days} onChange={(e) => setF({ ...f, eta_days: e.target.value })} /></Field></div>
          <div className="flex gap-2">
            <Button className="flex-1" loading={save.isPending} disabled={f.cover_letter.length < 20 || !(Number(f.bid_amount) > 0) || !(Number(f.eta_days) > 0)} onClick={() => save.mutate()}>{editing ? t('common.save') : t('jobs.apply')}</Button>
            {editing && <Button variant="ghost" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Invite people to apply (and, on a private post, to see it at all). */
function InvitePanel({ p }: { p: PostingDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = ['invites', p.id];
  const list = useQuery({ queryKey: key, queryFn: async () => (await api.get<Invite[]>(`/postings/${p.id}/invites`)).data });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const drop = useMutation({ mutationFn: async (id: string) => api.delete(`/postings/${p.id}/invites/${id}`), onSuccess: refresh });
  const add = async (body: InviteBody) => { await api.post(`/postings/${p.id}/invites`, body); await refresh(); };
  return (
    <div className="card space-y-3 p-5">
      <div><h2 className="font-semibold">{t('jobs.invite.title')}</h2><p className="text-sm text-muted-fg">{t(p.visibility === 'private' ? 'jobs.invite.private' : p.visibility === 'university' ? 'jobs.invite.university' : 'jobs.invite.public')}</p></div>
      {drop.isError && <Alert tone="danger">{errorMessage(drop.error, t)}</Alert>}
      {!!list.data?.length && <div className="flex flex-wrap gap-2">{list.data.map((i) => <Chip key={i.id} label={i.name ? `${i.name} (${i.label})` : i.label} onRemove={() => drop.mutate(i.id)} />)}</div>}
      {p.status === 'open' && <InviteField onAdd={add} />}
    </div>
  );
}

/** Shortlisted first, then the unanswered ones, then the settled ones; each group stays oldest first. */
const rank = (status: string) => (status === 'accepted' ? 0 : status === 'shortlisted' ? 1 : status === 'submitted' ? 2 : 3);

/** The poster's side: proposals, the hired team (one contract each) and invitations. */
function OwnerPanel({ p, refresh }: { p: PostingDetail; refresh: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const proposals = useQuery({ queryKey: ['proposals', p.id], queryFn: async () => (await api.get<Proposal[]>(`/postings/${p.id}/proposals`)).data });
  const team = useQuery({ queryKey: ['contracts', 'posting', p.id], queryFn: async () => (await api.get<ContractSummary[]>(`/postings/${p.id}/contracts`)).data });
  const after = () => { refresh(); qc.invalidateQueries({ queryKey: ['proposals', p.id] }); qc.invalidateQueries({ queryKey: ['contracts'] }); };
  const hire = useMutation({ mutationFn: async (id: string) => api.post(`/proposals/${id}/accept`), onSuccess: after, onError: after });
  const answer = useMutation({
    mutationFn: async ({ id, verb }: { id: string; verb: 'shortlist' | 'unshortlist' | 'decline' }) => (
      verb === 'unshortlist' ? api.delete(`/proposals/${id}/shortlist`) : api.post(`/proposals/${id}/${verb}`)),
    onSuccess: after, onError: after,
  });
  const busy = (id: string, verb: string) => answer.isPending && answer.variables?.id === id && answer.variables.verb === verb;
  const close = useMutation({ mutationFn: async () => api.post(`/postings/${p.id}/close-hiring`), onSuccess: after });
  const failed = hire.error ?? answer.error ?? close.error;
  return (
    <div className="space-y-4">
      {failed && <Alert tone="danger">{errorMessage(failed, t)}</Alert>}
      {!!team.data?.length && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">{t('jobs.team', { n: num(p.hired), of: num(p.team_size) })}</h2>
          {team.data.map((c) => (
            <Link key={c.id} to={`/app/contracts/${c.id}`} className="card card-hover block space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><b>{c.freelancer_name} · {taka(c.amount)}</b><ContractStatusBadge status={c.status} /></div>
              <MilestoneCounts counts={c.milestones} />
            </Link>
          ))}
        </div>
      )}
      <div className="space-y-3" data-section="proposals">
        <h2 className="text-lg font-semibold">{t('jobs.proposals')}</h2>
        <QueryState query={proposals} empty={<p className="text-sm text-muted-fg">{t('jobs.noProposals')}</p>}>
        {(rows) => <div className="space-y-3">{[...rows].sort((a, b) => rank(a.status) - rank(b.status)).map((x) => (
          <article key={x.id} className="card space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{x.freelancer_name}{x.freelancer_username && <span className="font-normal text-muted-fg"> @{x.freelancer_username}</span>}{x.freelancer_rating > 0 && <span className="font-normal text-warn"> ★ {rating(x.freelancer_rating)}</span>}</span>
              <Badge>{t(`jobs.proposalStatus.${x.status}`)}</Badge>
            </div>
            <p className="text-sm font-bold text-primary">{taka(x.bid_amount)} · {t('jobs.days', { n: num(x.eta_days) })}</p>
            <p className="whitespace-pre-line break-words text-sm">{x.cover_letter}</p>
            {p.status === 'open' && ['submitted', 'shortlisted'].includes(x.status) && (
              <div className="flex flex-wrap items-center gap-2">
                <ConfirmButton label={t('jobs.accept')} loading={hire.isPending && hire.variables === x.id} onConfirm={() => hire.mutate(x.id)} />
                {x.status === 'submitted'
                  ? <Button size="sm" variant="secondary" loading={busy(x.id, 'shortlist')} onClick={() => answer.mutate({ id: x.id, verb: 'shortlist' })}>{t('jobs.shortlist')}</Button>
                  : <Button size="sm" variant="secondary" loading={busy(x.id, 'unshortlist')} onClick={() => answer.mutate({ id: x.id, verb: 'unshortlist' })}>{t('jobs.unshortlist')}</Button>}
                <ConfirmButton variant="secondary" label={t('jobs.decline')} loading={busy(x.id, 'decline')} onConfirm={() => answer.mutate({ id: x.id, verb: 'decline' })} />
              </div>
            )}
          </article>
        ))}</div>}
        </QueryState>
        {p.status === 'open' && <ConfirmButton variant="secondary" label={t(p.hired ? 'jobs.closeHiring' : 'jobs.cancelPost')} loading={close.isPending} onConfirm={() => close.mutate()} />}
      </div>
    </div>
  );
}

export function JobDetail() {
  const { id } = useParams();
  const me = useAuth((s) => s.me);
  const ready = useAuth((s) => s.ready);
  if (!ready) return <Loading rows={2} className="h-40" />;
  return me ? <MemberJob key={id} id={id!} /> : <GuestJob key={id} id={id!} />;
}

function MemberJob({ id }: { id: string }) {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me)!;
  const qc = useQueryClient();
  // lives here, not in ApplyPanel: the panel is re-keyed when the proposal's status changes, and would lose "sent" with it
  const [proposalSent, setProposalSent] = useState(false);
  const post = useQuery({ queryKey: ['posting', id, me.id], queryFn: async () => (await api.get<PostingDetail>(`/postings/${id}`)).data });
  usePageMeta({ title: post.data?.title, noindex: true }); // job posts are not for search engines
  if (!post.data) return post.isError ? <ErrorState error={post.error} onRetry={() => void post.refetch()} /> : <Loading rows={2} className="h-40" />;
  const p = post.data;
  const mine = p.poster_id === me.id;
  const refresh = () => qc.invalidateQueries({ queryKey: ['posting', id] });
  return (
    <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr] lg:items-start">
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap gap-2"><Badge tone="primary">{t(`jobs.type.${p.post_type}`)}</Badge><PostStatusBadge status={p.status} />{p.visibility !== 'public' && <Badge tone="warn">{t(`jobs.visibilities.${p.visibility}`)}</Badge>}</div>
        <h1 className="break-words text-3xl font-bold">{p.title}</h1>
        <p className="text-sm text-muted-fg">{t('jobs.postedBy', { name: p.poster_name })} · {dateFmt(p.created_at)}{p.deadline && ` · ${t('jobs.deadline')}: ${dateFmt(p.deadline)}`}</p>
        <p className="text-xl font-bold text-primary">{budget(p)}</p>
        <p className="whitespace-pre-line break-words leading-relaxed">{p.description}</p>
        <div className="flex flex-wrap gap-2">{p.skills.map((s) => <Badge key={s}>{s}</Badge>)}</div>
        {mine && <div className="pt-4"><OwnerPanel p={p} refresh={refresh} /></div>}
      </div>
      {mine ? <InvitePanel p={p} />
        : !isMember(me) ? <GateCard title={t('guest.applyTitle')} text={t('guest.otherTypeText')} />
        : <ApplyPanel key={p.my_proposal?.status ?? 'none'} p={p} refresh={refresh} done={proposalSent} setDone={setProposalSent} />}
    </div>
  );
}

const BLANK_POST = { post_type: 'task', visibility: 'public', title: '', description: '', budget_min: '', budget_max: '', team_size: '1', deadline: '' };

export function NewPost() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [draft] = useState(() => readDraft<{ f: typeof BLANK_POST; skills: string[] }>('post'));
  const [f, setF] = useState({ ...BLANK_POST, ...draft?.f });
  const [skills, setSkills] = useState<string[]>(draft?.skills ?? []);
  const typed = !!(f.title || f.description || skills.length);
  useEffect(() => saveDraft('post', typed ? { f, skills } : null), [f, skills, typed]); // never the invitations
  const [invites, setInvites] = useState<{ body: InviteBody; label: string }[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const same = (a: InviteBody, b: InviteBody) => (a.email ?? '').toLowerCase() === (b.email ?? '').toLowerCase() && a.username === b.username;
  const submit = async () => {
    setErr('');
    setBusy(true);
    try {
      const { data } = await api.post('/postings', {
        post_type: f.post_type, visibility: f.visibility, title: f.title, description: f.description, skills,
        budget_min: f.budget_min || null, budget_max: f.budget_max || null, team_size: f.post_type === 'project' ? Number(f.team_size) : 1,
        deadline: f.deadline ? new Date(`${f.deadline}T23:59:00`).toISOString() : null, invites: invites.map((i) => i.body),
      });
      saveDraft('post', null);
      nav(`/jobs/${data.id}`);
    } catch (x) { setErr(errorMessage(x, t)); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={t('nav.postJob')} />
      <div className="card space-y-4 p-4 sm:p-6">
        {err && <Alert tone="danger">{err}</Alert>}
        {typed && <DraftNote text={t('draft.saved')} onDiscard={() => { setF(BLANK_POST); setSkills([]); setInvites([]); }} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('jobs.kind')}><Select value={f.post_type} onChange={(e) => setF({ ...f, post_type: e.target.value })}>{['job', 'task', 'project'].map((x) => <option key={x} value={x}>{t(`jobs.type.${x}`)}</option>)}</Select></Field>
          <Field label={t('jobs.visibility')}><Select value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value })}>{['public', 'university', 'private'].map((x) => <option key={x} value={x}>{t(`jobs.visibilities.${x}`)}</option>)}</Select></Field>
        </div>
        <Field label={t('listing.title')}><Input maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={t('listing.description')} hint={t('jobs.descriptionHint')}><Textarea rows={6} maxLength={8000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <SkillInput value={skills} onChange={setSkills} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('jobs.budgetMin')}><Input type="number" min={0} value={f.budget_min} onChange={(e) => setF({ ...f, budget_min: e.target.value })} /></Field>
          <Field label={t('jobs.budgetMax')}><Input type="number" min={0} value={f.budget_max} onChange={(e) => setF({ ...f, budget_max: e.target.value })} /></Field>
          <Field label={t('jobs.deadline')} hint={t('common.optional')}><Input type="date" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} /></Field>
          {f.post_type === 'project' && <Field label={t('jobs.teamSize')} hint={t('jobs.teamSizeHint')}><Input type="number" min={1} max={50} value={f.team_size} onChange={(e) => setF({ ...f, team_size: e.target.value })} /></Field>}
        </div>
        {f.visibility === 'private' && (
          <div className="space-y-2">
            <InviteField onAdd={(body, label) => setInvites((x) => (x.some((i) => same(i.body, body)) ? x : [...x, { body, label }]))} />
            {invites.length > 0 ? <div className="flex flex-wrap gap-2">{invites.map((i) => <Chip key={i.label} label={i.label} onRemove={() => setInvites((x) => x.filter((y) => y !== i))} />)}</div> : <p className="text-sm text-warn">{t('errors.private_needs_invites')}</p>}
          </div>
        )}
        <Button size="lg" className="w-full" loading={busy} onClick={submit} disabled={f.title.length < 5 || f.description.length < 20 || (f.visibility === 'private' && !invites.length)}>{t('jobs.post')}</Button>
      </div>
    </div>
  );
}

export function MyPosts() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ['my-posts', page], placeholderData: (p) => p, queryFn: async () => (await api.get<Page<MyPosting>>('/postings', { params: { mine: true, page } })).data });
  return (
    <div>
      <PageHeader title={t('nav.myPosts')} actions={<LinkButton to="/app/posts/new">{t('nav.postJob')}</LinkButton>} />
      <QueryState query={query} isEmpty={(d) => !d.items.length} loading={<Loading rows={2} grid="grid gap-4 md:grid-cols-2" className="h-36" />} empty={<EmptyState icon={<Briefcase className="h-7 w-7" />} title={t('jobs.noneMine')} action={<LinkButton to="/app/posts/new">{t('nav.postJob')}</LinkButton>} />}>
        {(d) => <div className="grid gap-4 md:grid-cols-2">{d.items.map((p) => <JobCard key={p.id} p={p} />)}</div>}
      </QueryState>
      {query.data && <Pager page={page} total={query.data.total} size={query.data.page_size} onPage={setPage} />}
    </div>
  );
}
