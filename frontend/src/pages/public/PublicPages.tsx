import { useMutation, useQuery } from '@tanstack/react-query';
import { BookOpen, ChevronLeft, ChevronRight, Heart, MapPin, MessageSquare, PackageSearch, Search, ShoppingCart, SlidersHorizontal, Wrench } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CategoryChips } from '@/components/CategoryChips';
import { TiltCard } from '@/components/fx/Motion';
import { AccountPrompt } from '@/components/guest';
import { Gallery } from '@/components/images';
import { AddToCartButton, DistrictSelect, InstitutionPicker, ListingCard, LISTING_GRID, SaveButton } from '@/components/shared';
import { Alert, Badge, Button, EmptyState, Field, Input, LinkButton, Loading, PageHeader, QueryState, Select } from '@/components/ui';
import { num, rating, taka } from '@/i18n';
import { api, errorMessage, isMemberListing, type Category, type Institution, type Listing, type ListingBase, type Page, type PublicListing } from '@/lib/api';
import { chipCategories } from '@/lib/homeSections';
import { useIsWide } from '@/lib/useIsWide';
import { GUEST_MAX_RESULTS, useAreaChildren, useCategories, useDebounced, useDivisions, useInstitution, useInstitutionSearch, useLocalName, useViewer } from '@/lib/hooks';
import { rememberIntent, takeIntent, type Action } from '@/lib/intent';
import { usePageMeta } from '@/lib/meta';
import { useCart, useSetCart, useSetWish, useWishlist } from '@/lib/saved';
import { isMember, useAuth } from '@/store/auth';

// only a signed-in buyer opens this, and only after a tap
const CheckoutModal = lazy(() => import('@/components/CheckoutModal'));

const cardSkeletons = (n: number, grid: string) => <Loading rows={n} grid={grid} className="aspect-[3/4]" />;

export function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  const { t } = useTranslation();
  if (total <= size) return null;
  return (
    <nav aria-label={t('common.pagination')} className="mt-6 flex items-center justify-center gap-2">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('common.previousPage')}><ChevronLeft className="h-4 w-4" aria-hidden /></Button>
      <span className="px-3 text-sm" aria-current="page">{t('common.page')} {num(page)}</span>
      <Button variant="secondary" disabled={page * size >= total} onClick={() => onPage(page + 1)} aria-label={t('common.nextPage')}><ChevronRight className="h-4 w-4" aria-hidden /></Button>
    </nav>
  );
}

// -------------------------------------------------------------------- Browse
function BrowseFilters({ get, set, clear }: { get: (k: string) => string; set: (k: string, v: string, extra?: Record<string, string>) => void; clear: () => void }) {
  const { t } = useTranslation();
  const cats = useCategories().data ?? [];
  const local = useLocalName();
  const families = cats.filter((c) => !c.parent_id && (!get('kind') || c.kind === get('kind')));
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h2 className="font-semibold">{t('listing.filters')}</h2><button type="button" className="link min-h-9 text-sm" onClick={clear}>{t('listing.clear')}</button></div>
      <Field label={t('listing.type')}>
        <Select value={get('kind')} onChange={(e) => set('kind', e.target.value, { category_id: '' })}>
          <option value="">{t('common.all')}</option><option value="book">{t('listing.book')}</option><option value="instrument">{t('listing.instrument')}</option>
        </Select>
      </Field>
      {!!families.length && (
        <Field label={t('listing.category')}>
          <Select value={get('category_id')} onChange={(e) => set('category_id', e.target.value)}>
            <option value="">{t('common.all')}</option>
            {families.map((f) => (
              <optgroup key={f.id} label={local(f)}>
                <option value={f.id}>{local(f)}: {t('common.all')}</option>
                {cats.filter((c) => c.parent_id === f.id).map((c) => <option key={c.id} value={c.id}>{local(c)}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
      )}
      <Field label={t('listing.condition')}>
        <Select value={get('new_or_used')} onChange={(e) => set('new_or_used', e.target.value)}><option value="">{t('common.all')}</option><option value="new">{t('listing.new')}</option><option value="used">{t('listing.used')}</option></Select>
      </Field>
      <Field label={t('listing.forUniversity')}><InstitutionPicker value={get('institution_id') || null} onChange={(id) => set('institution_id', id ?? '')} placeholder={t('listing.allUniversities')} /></Field>
      <Field label={t('listing.area')}><DistrictSelect value={get('area_id')} onChange={(v) => set('area_id', v)} allLabel={t('listing.allAreas')} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('listing.minPrice')}><Input type="number" inputMode="numeric" min={0} value={get('min_price')} onChange={(e) => set('min_price', e.target.value)} /></Field>
        <Field label={t('listing.maxPrice')}><Input type="number" inputMode="numeric" min={0} value={get('max_price')} onChange={(e) => set('max_price', e.target.value)} /></Field>
      </div>
    </div>
  );
}

export function BrowsePage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const get = (k: string) => sp.get(k) ?? '';
  const set = (k: string, v: string, extra?: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [key, value] of Object.entries({ [k]: v, ...extra })) { if (value) n.set(key, value); else n.delete(key); }
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  const page = Number(get('page') || 1);
  // the box answers at once; the URL (and so the search) follows when typing pauses
  const [text, setText] = useState(get('q'));
  const settled = useDebounced(text);
  useEffect(() => { if (settled !== get('q')) set('q', settled); }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps
  const urlQ = get('q');
  useEffect(() => setText(urlQ), [urlQ]); // back button, "clear filters"
  const [showFilters, setShowFilters] = useState(false);
  const sorts = [...(urlQ ? ['relevance'] : []), 'newest', 'price_asc', 'price_desc', 'rating'];
  const sort = sorts.includes(get('sort')) ? get('sort') : sorts[0];
  const params = Object.fromEntries([...sp.entries()].filter(([k, v]) => v && !(k === 'sort' && v !== sort)));
  const { viewer } = useViewer();
  const query = useQuery({ queryKey: ['browse', params, viewer], queryFn: async () => (await api.get<Page<ListingBase>>('/listings', { params: { ...params, page_size: 24 } })).data, placeholderData: (p) => p });
  const wide = useIsWide('(min-width: 1024px)');
  const local = useLocalName();
  const inst = useInstitution(get('institution_id')).data;
  const categories = useCategories().data ?? [];
  const category = categories.find((c) => c.id === get('category_id')) ?? null;
  // the chip is the category: a type filter that contradicts it would show nothing
  const pickCategory = (c: Category | null) => set('category_id', c?.id ?? '', { kind: '' });
  const active = [...sp.keys()].filter((k) => !['q', 'sort', 'page'].includes(k)).length;
  const clear = () => { setText(''); setSp({}, { replace: true }); };
  usePageMeta({ title: [category && local(category), inst && local(inst)].filter(Boolean).join(', ') || t('nav.browse'), description: t('home.heroSub') });
  const grid = `${LISTING_GRID} md:grid-cols-3`;

  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-6">
      <search className="card block h-fit space-y-4 p-4 lg:sticky lg:top-20">
        <div className="flex gap-2">
          <Input type="search" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('home.searchPlaceholder')} aria-label={t('common.search')} />
          <Button type="button" variant="secondary" className="shrink-0 lg:hidden" aria-expanded={showFilters} aria-controls="filters" onClick={() => setShowFilters((v) => !v)}>
            <SlidersHorizontal className="h-4 w-4" aria-hidden />{t('listing.filters')}{active > 0 && <Badge tone="primary">{num(active)}</Badge>}
          </Button>
        </div>
        {/* built only when shown: a phone with the panel closed fetches no district or category list */}
        <div id="filters">{(wide || showFilters) && <BrowseFilters get={get} set={set} clear={clear} />}</div>
      </search>
      <section className="min-w-0">
        <div className="mb-3"><CategoryChips categories={chipCategories(categories, undefined, category)} activeId={category?.id ?? null} onSelect={pickCategory} /></div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0"><h1 className="break-words text-xl font-bold">{[category && local(category), inst && local(inst)].filter(Boolean).join(', ') || t('nav.browse')}</h1><p className="text-sm text-muted-fg" role="status">{query.data ? t('listing.results', { n: num(query.data.total) }) : ''}</p></div>
          <Select className="!w-auto" aria-label={t('common.sortBy')} value={sort} onChange={(e) => set('sort', e.target.value)}>{sorts.map((s) => <option key={s} value={s}>{t(`listing.sort.${s}`)}</option>)}</Select>
        </div>
        <QueryState query={query} isEmpty={(d) => !d.items.length} loading={cardSkeletons(6, grid)}
          empty={<EmptyState icon={<PackageSearch className="h-7 w-7" />} title={t('listing.noMatch')} hint={t('listing.noMatchHint')} action={sp.size ? <Button variant="secondary" onClick={clear}>{t('listing.clear')}</Button> : <LinkButton to="/app/sell">{t('home.sellCta')}</LinkButton>} />}>
          {(d) => (
            <>
              <div className={grid}>{d.items.map((l, i) => <ListingCard key={l.id} l={l} eager={i < 2} heading="h2" />)}</div>
              <Pager page={page} total={viewer === 'guest' ? Math.min(d.total, GUEST_MAX_RESULTS) : d.total} size={d.page_size} onPage={(p) => set('page', String(p))} />
            </>
          )}
        </QueryState>
      </section>
    </div>
  );
}

// ------------------------------------------------------------- Universities
export function UniversitiesPage() {
  const { t } = useTranslation();
  usePageMeta({ title: t('nav.universities'), description: t('home.pickUniversity') });
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [division, setDivision] = useState('');
  const [district, setDistrict] = useState('');
  const [upazila, setUpazila] = useState('');
  const local = useLocalName();
  const divisions = useDivisions().data ?? [];
  const districts = useAreaChildren(division || undefined).data ?? [];
  const upazilas = useAreaChildren(district || undefined).data ?? [];
  // The deepest chosen level wins; the API includes everything below it. 500 is the API maximum.
  const settled = useDebounced(q, 250);
  const query = useInstitutionSearch(settled, kind || undefined, upazila || district || division, 500);
  const counts = useQuery({ queryKey: ['inst-count'], queryFn: async () => (await api.get<Record<string, number>>('/institutions/count')).data });
  const kinds = ['public_university', 'private_university', 'international_university', 'special_university', 'medical_college', 'dental_college'];
  const reset = () => { setQ(''); setKind(''); setDivision(''); setDistrict(''); setUpazila(''); };
  return (
    <div>
      <PageHeader title={t('nav.universities')} sub={t('home.pickUniversity')} />
      <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label={t('listing.type')}>
        <button type="button" className="chip" aria-pressed={!kind} onClick={() => setKind('')}>{t('common.all')}</button>
        {kinds.map((k) => <button type="button" key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{t(`institution.kinds.${k}`)}{counts.data?.[k] != null && <span>({num(counts.data[k])})</span>}</button>)}
      </div>
      <div className="relative mb-4 max-w-xl"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden /><Input type="search" className="!pl-9" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('common.search')} placeholder={t('home.universityPlaceholder')} /></div>
      <div className="mb-6 grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label={t('institution.division')}>
          <Select value={division} onChange={(e) => { setDivision(e.target.value); setDistrict(''); setUpazila(''); }}>
            <option value="">{t('common.all')}</option>
            {divisions.map((a) => <option key={a.id} value={a.id}>{local(a)}</option>)}
          </Select>
        </Field>
        <Field label={t('institution.district')}>
          <Select value={district} disabled={!division} onChange={(e) => { setDistrict(e.target.value); setUpazila(''); }}>
            <option value="">{t('common.all')}</option>
            {districts.map((a) => <option key={a.id} value={a.id}>{local(a)}</option>)}
          </Select>
        </Field>
        <Field label={t('institution.upazila')}>
          <Select value={upazila} disabled={!district} onChange={(e) => setUpazila(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {upazilas.map((a) => <option key={a.id} value={a.id}>{local(a)}</option>)}
          </Select>
        </Field>
      </div>
      <QueryState query={query} loading={<Loading rows={9} grid="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" className="h-24" />} empty={<EmptyState title={t('common.noResults')} action={<Button variant="secondary" onClick={reset}>{t('listing.clear')}</Button>} />}>
        {(data: Institution[]) => (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.map((i) => (
              // content-visibility: hundreds of rows, only those on screen are laid out
              <li key={i.id} className="min-w-0 [contain-intrinsic-block-size:auto_7rem] [content-visibility:auto]">
                <Link to={`/browse?institution_id=${i.id}`} className="block h-full">
                  <TiltCard className="flex h-full flex-col items-start gap-2 p-4" max={3}>
                    <h2 className="font-semibold leading-snug">{local(i)}</h2>
                    <Badge tone="primary">{t(`institution.kinds.${i.kind}`)}</Badge>
                    {i.city && <p className="flex items-center gap-1 text-sm text-muted-fg"><MapPin className="h-3.5 w-3.5" aria-hidden />{i.city}</p>}
                  </TiltCard>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}

// ------------------------------------------------------------ Listing detail
/** The buttons for someone who cannot buy yet: they look like the real ones and say what is needed. */
function LockedActions({ listing, signedIn, onTap }: { listing: ListingBase; signedIn: boolean; onTap: (a: Action) => void }) {
  const { t } = useTranslation();
  const gone = listing.quantity < 1 || listing.status !== 'active';
  return (
    <>
      <Button size="lg" onClick={() => onTap('buy')} disabled={gone}>{t('listing.buyNow')}</Button>
      <Button size="lg" variant="secondary" onClick={() => onTap('cart')} disabled={gone}><ShoppingCart className="h-5 w-5" aria-hidden />{t('cart.add')}</Button>
      {!signedIn && (
        <>
          <Button size="lg" variant="secondary" onClick={() => onTap('save')}><Heart className="h-5 w-5" aria-hidden />{t('wishlist.add')}</Button>
          <Button size="lg" variant="ghost" onClick={() => onTap('chat')}><MessageSquare className="h-5 w-5" aria-hidden />{t('listing.chat')}</Button>
        </>
      )}
    </>
  );
}

/** Back from signing in: do what was asked before leaving (lib/intent). Someone not verified yet keeps the wish. */
function useResume(listing: Listing | null, run: Record<Action, (l: Listing) => void>) {
  const me = useAuth((s) => s.me);
  const cart = useCart();
  const wishlist = useWishlist();
  useEffect(() => {
    if (!isMember(me) || !listing || listing.seller_id === me.id || !cart.data || !wishlist.data) return;
    const action = takeIntent(`/listing/${listing.id}`);
    const onSale = listing.quantity > 0 && listing.status === 'active';
    if (action === 'buy' && onSale) run.buy(listing);
    if (action === 'cart' && onSale && !cart.data.some((x) => x.listing.id === listing.id)) run.cart(listing);
    if (action === 'save' && !wishlist.data.some((x) => x.id === listing.id)) run.save(listing);
    if (action === 'chat') run.chat(listing);
  }, [me, listing, cart.data, wishlist.data]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function ListingDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const me = useAuth((s) => s.me);
  const { viewer, ready } = useViewer();
  const [checkout, setCheckout] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const query = useQuery({ queryKey: ['listing', id, viewer], enabled: ready, queryFn: async () => (await api.get<Listing | PublicListing>(`/listings/${id}`)).data });
  const l = query.data;
  const member = l && isMemberListing(l) ? l : null;
  const inst = useInstitution(l?.institution_id).data;
  const local = useLocalName();
  const seller = useQuery({ queryKey: ['seller', member?.seller_id], enabled: !!member && !!me, queryFn: async () => (await api.get<{ display_name: string; rating_as_seller: number; rating_count: number }>(`/users/${member!.seller_id}`)).data });
  usePageMeta({ title: l?.title, description: l && (l.description || l.title), image: l?.images[0]?.url });
  // one count per visitor per day is the server's job; a failure here is nobody's concern
  const seen = l && !(member && member.seller_id === me?.id) ? l.id : null;
  useEffect(() => { if (seen) api.post(`/listings/${seen}/view`).catch(() => {}); }, [seen]);

  const chat = useMutation({
    mutationFn: async (x: Listing) => (await api.post<{ id: string }>('/conversations', { other_user_id: x.seller_id, kind: 'listing', context_id: x.id })).data,
    onSuccess: (c) => nav(`/app/messages?c=${c.id}`),
  });
  const setCart = useSetCart();
  const setWish = useSetWish();
  useResume(member, {
    buy: () => setCheckout(true),
    cart: (x) => setCart.mutate({ listing: x, quantity: 1, announce: true }),
    save: (x) => setWish.mutate({ listing: x, saved: true }),
    chat: (x) => chat.mutate(x),
  });

  return (
    <QueryState query={query} loading={<Loading rows={2} grid="grid gap-8 lg:grid-cols-2" className="aspect-[4/3]" />}>
      {(l) => {
        const own = me && isMemberListing(l) ? l : null;
        const mine = !!own && me?.id === own.seller_id;
        const shopKey = isMemberListing(l) ? l.shop_id : l.shop_slug;
        const Icon = l.kind === 'book' ? BookOpen : Wrench;
        const locked = (action: Action) => { rememberIntent(`/listing/${l.id}`, action); setPrompt(true); };
        const facts = [['listing.isbn', l.isbn], ['listing.publisher', l.publisher], ['listing.brand', l.brand], ['listing.course', l.course_code], ['auth.department', l.department]] as const;
        const who = isMemberListing(l)
          ? seller.data && { name: seller.data.display_name, rating: seller.data.rating_as_seller, count: seller.data.rating_count }
          : { name: l.seller.first_name, rating: l.seller.rating, count: l.seller.rating_count };
        return (
          <article className="grid gap-6 lg:grid-cols-2 lg:gap-8">
            <Gallery key={l.id} images={l.images} title={l.title} empty={<Icon className="h-28 w-28 text-muted-fg" aria-hidden />} />
            <div className="min-w-0 space-y-4">
              <h1 className="break-words text-2xl font-bold leading-tight sm:text-3xl">{l.title}</h1>
              {l.author && <p className="text-muted-fg">{l.author}{l.edition ? `, ${l.edition}` : ''}</p>}
              <p className="price-tag text-2xl sm:text-3xl">{taka(l.price)}</p>
              <div className="flex flex-wrap gap-2"><Badge tone={l.condition === 'new' ? 'success' : 'muted'}>{t(`listing.conditions.${l.condition}`)}</Badge><Badge>{t(`listing.${l.kind}`)}</Badge>{inst && <Badge tone="primary">{local(inst)}</Badge>}{!own && l.district && <Badge>{local(l.district)}</Badge>}</div>
              <p className="text-sm text-muted-fg">{l.quantity > 0 ? t('listing.inStock', { n: num(l.quantity) }) : t('listing.soldOut')}</p>
              {mine && own?.status === 'archived' && (
                <Alert tone="warn" action={<LinkButton size="sm" variant="secondary" to={`${me?.account_type === 'shop' ? '/shop' : '/app'}/listings?status=deleted`}>{t('listing.openDeleted')}</LinkButton>}>{t('listing.deletedBanner')}</Alert>
              )}
              {mine && own && own.status !== 'archived' && (
                <Alert tone={own.status === 'paused' ? 'warn' : 'primary'} action={<LinkButton size="sm" variant="secondary" to={`${me?.account_type === 'shop' ? '/shop' : '/app'}/listings/${l.id}/edit`}>{t('mine.edit')}</LinkButton>}>
                  {t(own.status === 'paused' ? 'listing.pausedBanner' : 'listing.yours')}
                </Alert>
              )}
              {!mine && (
                <div className="flex flex-wrap gap-3">
                  {own && isMember(me) ? (
                    <>
                      <Button size="lg" onClick={() => setCheckout(true)} disabled={l.quantity < 1 || l.status !== 'active'}>{t('listing.buyNow')}</Button>
                      <AddToCartButton listing={own} />
                    </>
                  ) : <LockedActions listing={l} signedIn={!!me} onTap={locked} />}
                  <SaveButton listing={l} withLabel />
                  {own && <Button size="lg" variant="ghost" onClick={() => chat.mutate(own)} loading={chat.isPending}>{t('listing.chat')}</Button>}
                  {chat.isError && <Alert tone="danger">{errorMessage(chat.error, t)}</Alert>}
                </div>
              )}
              {l.description && <p className="max-w-prose whitespace-pre-line break-words leading-relaxed">{l.description}</p>}
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-muted-fg">{t(k)}</dt><dd className="break-words font-medium">{v}</dd></div>)}
              </dl>
              {who && (
                <p className="card flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                  <span>{t('listing.sellerLabel')}: <b>{who.name}</b></span>
                  {shopKey && <Link to={`/store/${shopKey}`} className="font-semibold text-primary underline">{t('listing.viewShop')}</Link>}
                  <span className="text-muted-fg">{who.count ? t('listing.sellerRating', { rating: rating(who.rating), n: num(who.count) }) : t('listing.noRating')}</span>
                </p>
              )}
            </div>
            <AccountPrompt open={prompt} onClose={() => setPrompt(false)} text={t('guest.promptBuy')} />
            {checkout && own && <Suspense fallback={null}><CheckoutModal onClose={() => setCheckout(false)} lines={[{ listing: own, quantity: 1 }]} editQuantity /></Suspense>}
          </article>
        );
      }}
    </QueryState>
  );
}
