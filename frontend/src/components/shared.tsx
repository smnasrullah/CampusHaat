import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { BookOpen, Check, Copy, GraduationCap, Heart, Languages, MapPin, Monitor, Moon, Search, ShoppingCart, Sun, Wrench } from 'lucide-react';
import { useId, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { setLanguage, taka } from '@/i18n';
import { isMemberListing, type Listing, type ListingBase } from '@/lib/api';
import { useDebounced, useDistricts, useInstitution, useInstitutionSearch, useLocalName } from '@/lib/hooks';
import { preconnect } from '@/lib/preconnect';
import { useCart, useSetCart, useSetWish, useWishlist } from '@/lib/saved';
import { useTheme } from '@/theme/ThemeProvider';
import { useAuth } from '@/store/auth';
import { TiltCard } from './fx/Motion';
import { Badge, Button, Loading, QueryState, Select } from './ui';
import { Dropdown } from './ui/Dropdown';

export function Logo({ to = '/' }: { to?: string }) {
  const { t } = useTranslation();
  return (
    <Link to={to} className="flex min-h-11 shrink-0 items-center gap-2 font-bold tracking-tight">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-fg">
        <svg viewBox="0 0 32 32" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" aria-hidden><path d="M5 20V12l11-6 11 6v8l-11 6z" /><path d="M16 6v20M5 12l11 6 11-6" /></svg>
      </span>
      {/* on narrow phones the header needs the room: the mark stays, the name is still read out */}
      <span className="text-lg max-[419px]:sr-only">{t('app.name')}</span>
    </Link>
  );
}

export function LangToggle() {
  const { i18n } = useTranslation();
  const toBn = i18n.language !== 'bn';
  return (
    // the label is in the language it switches to, and is its own accessible name
    <button type="button" className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold hover:bg-muted" onClick={() => void setLanguage(toBn ? 'bn' : 'en')} lang={toBn ? 'bn' : 'en'}>
      <Languages className="h-4 w-4" aria-hidden />
      {toBn ? 'বাংলা' : 'EN'}
    </button>
  );
}

const THEME_ICON = { light: Sun, dark: Moon, system: Monitor };

export function ThemeToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { mode, setMode } = useTheme();
  const options = (['light', 'dark', 'system'] as const).map((value) => {
    const Icon = THEME_ICON[value];
    return { value, label: t(`common.${value}`), icon: <Icon className="h-[18px] w-[18px]" aria-hidden /> };
  });
  const Icon = THEME_ICON[mode];
  return (
    <Dropdown
      className={className}
      label={`${t('common.theme')}: ${t(`common.${mode}`)}`}
      title={t(`common.${mode}`)}
      value={mode}
      options={options}
      onChange={setMode}
      trigger={<Icon className="h-[18px] w-[18px]" aria-hidden />}
    />
  );
}

type PickerProps = { value?: string | null; onChange: (id: string | null) => void; placeholder?: string } & Pick<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className' | 'aria-describedby' | 'aria-invalid'>;

/** The order of the groups in the list, and which kinds each one holds. */
const GROUPS = [
  ['public', ['public_university']],
  ['private', ['private_university']],
  ['medical', ['medical_college', 'dental_college']],
  ['international', ['international_university']],
  ['other', ['special_university', 'other']],
] as const;

/**
 * Searchable picker over the real UGC-based list of universities & medical colleges (arrows, Enter, Esc).
 * Loading, failure, nothing found and results look different: an unreachable server never reads as "no results".
 */
export function InstitutionPicker({ value, onChange, placeholder, className, id, ...aria }: PickerProps) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const list = useId();
  const local = useLocalName();
  const term = useDebounced(q.trim(), 250);
  const query = useInstitutionSearch(term, undefined, undefined, 30, open);
  const selected = useInstitution(value).data;
  // the previous search's empty answer says nothing about this one
  const stale = query.isPlaceholderData && !query.data?.length;
  const found = (!stale && query.data) || [];
  const groups = GROUPS.map(([key, kinds]) => ({ key, rows: found.filter((i) => (kinds as readonly string[]).includes(i.kind)) })).filter((g) => g.rows.length);
  // what the arrow keys walk through, in the order shown
  const ids: (string | null)[] = [...(value && found.length ? [null] : []), ...groups.flatMap((g) => g.rows.map((i) => i.id))];
  const label = placeholder ?? t('home.universityPlaceholder');
  const close = () => { setOpen(false); setActive(-1); };
  const qc = useQueryClient();
  const pick = (v: string | null) => {
    const row = found.find((i) => i.id === v);
    if (row) qc.setQueryData(['institution', row.id], row); // its name shows at once
    onChange(v); setQ(''); close();
  };
  const show = () => { if (!open) { setQ(''); setOpen(true); } };
  const move = (step: 1 | -1) => {
    if (!ids.length) return;
    const i = active < 0 ? (step > 0 ? 0 : ids.length - 1) : (active + step + ids.length) % ids.length;
    setActive(i);
    document.getElementById(`${list}-${i}`)?.scrollIntoView({ block: 'nearest' });
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) show(); else move(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); if (query.isError) void query.refetch(); else if (active >= 0 && active < ids.length) pick(ids[active]); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); }
  };
  const option = (v: string | null, content: ReactNode) => {
    const i = ids.indexOf(v);
    return (
      // mouse down is cancelled on the whole popup, so the input keeps focus until the click arrives
      <div key={v ?? 'all'} id={`${list}-${i}`} role="option" aria-selected={v === (value ?? null)} onClick={() => { pick(v); (document.activeElement as HTMLElement | null)?.blur(); }}
        className={clsx('flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted', i === active && 'bg-muted ring-2 ring-inset ring-primary', v && v === value && 'bg-primary/12', !v && 'text-muted-fg')}>
        {content}
      </div>
    );
  };

  return (
    // focus may move to the Retry button inside; anywhere else closes the list
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}>
      <Search className="pointer-events-none absolute left-3 top-[calc(var(--control-h)/2)] h-4 w-4 -translate-y-1/2 text-muted-fg" aria-hidden />
      <input
        {...aria}
        id={id}
        className={clsx('input !pl-9', className)}
        role="combobox"
        aria-expanded={open}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 && active < ids.length ? `${list}-${active}` : undefined}
        aria-label={id ? undefined : label}
        autoComplete="off"
        placeholder={label}
        value={open ? q : selected ? local(selected) : ''}
        onFocus={show}
        onClick={show}
        onKeyDown={onKey}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(-1); }}
      />
      <div className={clsx('card absolute z-30 mt-2 max-h-72 w-full overflow-auto p-1 shadow-soft', !open && 'hidden')} onMouseDown={(e) => e.preventDefault()}>
        {open && (
          <QueryState
            compact
            query={{ data: stale ? undefined : query.data, isError: query.isError, error: query.error, isFetching: query.isFetching, refetch: query.refetch }}
            loading={<Loading rows={4} className="h-11" grid="space-y-1" />}
            empty={<p role="status" className="px-3 py-4 text-center text-sm text-muted-fg">{term ? t('institution.noMatch', { q: term }) : t('institution.none')}</p>}
          >
            {() => null}
          </QueryState>
        )}
        <div id={list} role="listbox" aria-label={label}>
          {open && !!found.length && (
            <>
              {value && option(null, <span>{t('listing.allUniversities')}</span>)}
              {groups.map((g) => (
                <div key={g.key} role="group" aria-labelledby={`${list}-${g.key}`}>
                  <div id={`${list}-${g.key}`} role="presentation" className="px-3 pb-1 pt-2 text-xs font-semibold text-muted-fg">{t(`institution.groups.${g.key}`)}</div>
                  {g.rows.map((i) => {
                    const district = local(i.district) || i.city;
                    return option(i.id, <><span className="min-w-0">{local(i)}</span>{district && <span className="shrink-0 text-xs text-muted-fg">{district}</span>}</>);
                  })}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function DistrictSelect({ value, onChange, allLabel, ...rest }: { value?: string; onChange: (id: string) => void; allLabel?: string } & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'>) {
  const { t } = useTranslation();
  const { data = [] } = useDistricts();
  const local = useLocalName();
  return (
    <Select {...rest} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{allLabel ?? t('common.choose')}</option>
      {data.map((d) => <option key={d.id} value={d.id}>{local(d)}</option>)}
    </Select>
  );
}

/** Heart: save for later. Filled at once; the server confirms afterwards. */
export function SaveButton({ listing, withLabel, className }: { listing: ListingBase; withLabel?: boolean; className?: string }) {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  const wishlist = useWishlist();
  const set = useSetWish();
  if (!me || !isMemberListing(listing) || me.id === listing.seller_id) return null;
  const saved = !!wishlist.data?.some((x) => x.id === listing.id);
  const label = t(saved ? 'wishlist.remove' : 'wishlist.add');
  const heart = <Heart className={clsx('h-5 w-5', saved && 'fill-danger text-danger')} aria-hidden />;
  return withLabel ? (
    <Button type="button" size="lg" variant="secondary" aria-pressed={saved} disabled={!wishlist.data} onClick={() => set.mutate({ listing, saved: !saved })} className={className}>{heart}{label}</Button>
  ) : (
    <button type="button" className={clsx('icon-btn !absolute z-10 border border-border !bg-card', className)} aria-pressed={saved} aria-label={`${label}: ${listing.title}`} disabled={!wishlist.data} onClick={() => set.mutate({ listing, saved: !saved })}>{heart}</button>
  );
}

export function AddToCartButton({ listing }: { listing: Listing }) {
  const { t } = useTranslation();
  const active = useAuth((s) => s.me?.status === 'active' && s.me.id !== listing.seller_id);
  const cart = useCart();
  const set = useSetCart();
  if (!active) return null;
  if (cart.data?.some((x) => x.listing.id === listing.id)) return <Link to="/app/cart" className="btn btn-secondary btn-lg"><Check className="h-5 w-5" aria-hidden />{t('cart.inCart')}</Link>;
  return (
    <Button type="button" size="lg" variant="secondary" disabled={!cart.data || listing.quantity < 1 || listing.status !== 'active'} onClick={() => set.mutate({ listing, quantity: 1, announce: true })}>
      <ShoppingCart className="h-5 w-5" aria-hidden />{t('cart.add')}
    </Button>
  );
}

/** `eager` for the cards visible without scrolling: their photo is the largest thing on screen. */
export function ListingCard({ l, eager, heading: Heading = 'h3' }: { l: ListingBase; eager?: boolean; heading?: 'h2' | 'h3' }) {
  const { t } = useTranslation();
  const isNew = l.condition === 'new';
  const Icon = l.kind === 'book' ? BookOpen : Wrench;
  const cover = l.images[0];
  if (cover) preconnect(cover.thumb_url);
  const local = useLocalName();
  const university = local(l.institution), district = local(l.district);
  return (
    <div className="relative min-w-0">
      <SaveButton listing={l} className="right-2 top-2" />
      <TiltCard className="relative h-full overflow-hidden">
        <div className="grid aspect-[4/3] place-items-center overflow-hidden rounded-t-[var(--radius)] bg-muted">
          {cover
            ? <img src={cover.thumb_url} alt="" width={480} height={360} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : 'auto'} decoding="async" className="h-full w-full object-cover" />
            : <Icon className="h-12 w-12 text-muted-fg" aria-hidden />}
        </div>
        <div className="space-y-2 p-3 sm:p-4">
          <p className="price-tag text-base sm:text-lg">{taka(l.price)}</p>
          <Heading className="line-clamp-2 break-words font-semibold leading-snug">
            {/* the link's hit area is the whole card */}
            <Link to={`/listing/${l.id}`} className="after:absolute after:inset-0 after:rounded-[var(--radius)] focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-primary">{l.title}</Link>
          </Heading>
          {l.author && <p className="line-clamp-1 text-sm text-muted-fg">{l.author}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={isNew ? 'success' : 'muted'}>{isNew ? t('listing.new') : t('listing.used')}</Badge>
            {l.quantity < 1 && <Badge tone="danger">{t('listing.soldOut')}</Badge>}
          </div>
          {(university || district) && (
            <dl className="space-y-1 text-xs text-muted-fg">
              {university && <div className="flex items-start gap-1.5"><dt className="shrink-0"><GraduationCap className="mt-0.5 h-3.5 w-3.5" aria-hidden /><span className="sr-only">{t('auth.university')}</span></dt><dd className="line-clamp-1 break-all">{university}</dd></div>}
              {district && <div className="flex items-start gap-1.5"><dt className="shrink-0"><MapPin className="mt-0.5 h-3.5 w-3.5" aria-hidden /><span className="sr-only">{t('institution.district')}</span></dt><dd className="line-clamp-1">{district}</dd></div>}
            </dl>
          )}
        </div>
      </TiltCard>
    </div>
  );
}

export const LISTING_GRID = 'grid grid-cols-2 gap-3 sm:gap-4';

export function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="icon-btn" aria-label={t(done ? 'common.copied' : 'common.copy')} onClick={() => { void navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? <Check className="h-4 w-4 text-success" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
      <span className="sr-only" role="status">{done ? t('common.copied') : ''}</span>
    </button>
  );
}
