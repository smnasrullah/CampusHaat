/** The job board for someone without an account: public posts as teasers, and a gate where the rest would be. */
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Briefcase, Lock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { GateCard, JoinButtons } from '@/components/guest';
import { Badge, Button, EmptyState, ErrorState, LinkButton, Loading, PageHeader, QueryState } from '@/components/ui';
import { dateFmt, num } from '@/i18n';
import { api, errorCode, type Page, type PublicPosting } from '@/lib/api';
import { GUEST_MAX_RESULTS, useDebounced, useLocalName } from '@/lib/hooks';
import { usePageMeta } from '@/lib/meta';
import { budget, JobFilterFields, NO_FILTERS, type Filters } from './jobParts';
import { Pager } from './PublicPages';

const bucket = (b: PublicPosting['proposal_count']) => b.replace(/\d+/g, (d) => num(Number(d)));

function Meta({ p }: { p: PublicPosting }) {
  const { t } = useTranslation();
  const local = useLocalName();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-fg">
      {p.institution_name && <span className="break-words">{local(p.institution_name)}</span>}
      <span>{dateFmt(p.created_at)}</span>
      <span>{t('jobs.proposalCount', { n: bucket(p.proposal_count) })}</span>
    </div>
  );
}

const Skills = ({ skills }: { skills: string[] }) => (skills.length ? <div className="flex flex-wrap gap-2">{skills.map((s) => <Badge key={s}>{s}</Badge>)}</div> : null);

function TeaserCard({ p }: { p: PublicPosting }) {
  const { t } = useTranslation();
  return (
    <Link to={`/jobs/${p.id}`} className="card card-hover block space-y-2 p-5">
      <Badge tone="primary">{t(`jobs.type.${p.post_type}`)}</Badge>
      <h2 className="break-words text-lg font-semibold">{p.title}</h2>
      <p className="line-clamp-2 break-words text-sm text-muted-fg">{p.description_excerpt}</p>
      <Skills skills={p.skills} />
      <p className="pt-1 text-sm font-bold text-primary">{budget(p)}</p>
      <Meta p={p} />
    </Link>
  );
}

export function GuestBoard() {
  const { t } = useTranslation();
  const [f, setF] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const set = (k: keyof Filters, v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const q = useDebounced(f.q);
  const sorts = [...(q ? ['relevance'] : []), 'newest', 'budget_high', 'budget_low'];
  const sort = sorts.includes(f.sort) ? f.sort : sorts[0];
  const params = { ...Object.fromEntries(Object.entries({ ...f, q, sort }).filter(([, v]) => v)), page };
  const query = useQuery({ queryKey: ['public-postings', params], placeholderData: (p) => p, queryFn: async () => (await api.get<Page<PublicPosting>>('/public/postings', { params })).data });
  const { data } = query;
  const clear = () => { setF(NO_FILTERS); setPage(1); };
  return (
    <div>
      <PageHeader title={t('jobs.title')} actions={<LinkButton to="/app/posts/new">{t('nav.postJob')}</LinkButton>} />
      <div className="card mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <JobFilterFields f={f} set={set} sort={sort} sorts={sorts} clear={clear} />
      </div>
      {data && <p className="mb-3 text-sm text-muted-fg" role="status">{t('listing.results', { n: num(data.total) })}</p>}
      <QueryState query={query} isEmpty={(d) => !d.items.length} loading={<Loading rows={4} grid="grid gap-4 md:grid-cols-2" className="h-40" />}
        empty={<EmptyState icon={<Briefcase className="h-7 w-7" />} title={t('jobs.empty')} action={<Button variant="secondary" onClick={clear}>{t('listing.clear')}</Button>} />}>
        {(d) => <div className="grid gap-4 md:grid-cols-2">{d.items.map((p) => <TeaserCard key={p.id} p={p} />)}</div>}
      </QueryState>
      {data && <Pager page={page} total={Math.min(data.total, GUEST_MAX_RESULTS)} size={data.page_size} onPage={setPage} />}
    </div>
  );
}

export function GuestJob({ id }: { id: string }) {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['public-posting', id], retry: false, queryFn: async () => (await api.get<PublicPosting>(`/public/postings/${id}`)).data });
  const p = query.data;
  usePageMeta({ title: p?.title, noindex: true });
  if (!p) {
    if (!query.isError) return <Loading rows={2} className="h-40" />;
    // private, university-only, finished and made-up addresses all look like this
    return errorCode(query.error) === 'posting_not_found'
      ? <EmptyState icon={<Lock className="h-7 w-7" />} title={t('guest.jobGone')} hint={t('guest.jobGoneText')} action={<JoinButtons className="flex flex-wrap justify-center gap-3" />} />
      : <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return (
    <div className="space-y-4">
      <Link to="/jobs" className="link inline-flex min-h-9 items-center gap-1 text-sm"><ArrowLeft className="h-4 w-4" aria-hidden />{t('jobs.allPosts')}</Link>
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-start">
        <article className="min-w-0 space-y-4">
          <Badge tone="primary">{t(`jobs.type.${p.post_type}`)}</Badge>
          <h1 className="break-words text-3xl font-bold">{p.title}</h1>
          <Meta p={p} />
          <p className="text-xl font-bold text-primary">{budget(p)}</p>
          <p className="max-w-prose break-words leading-relaxed">{p.description_excerpt}</p>
          <Skills skills={p.skills} />
        </article>
        <GateCard title={t('guest.jobTitle')} text={t('guest.jobText')} />
      </div>
    </div>
  );
}
