import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ListingPhotos, PhotoPicker, type PickedPhoto } from '@/components/images';
import { DistrictSelect, InstitutionPicker } from '@/components/shared';
import { Alert, Button, Field, Input, Loading, PageHeader, QueryState, Select, Textarea } from '@/components/ui';
import { num } from '@/i18n';
import { api, errorMessage, type Listing } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useCategories, useLocalName } from '@/lib/hooks';
import { useAuth } from '@/store/auth';

interface Values { kind: 'book' | 'instrument'; category_id: string; title: string; description: string; condition: string; price: string; quantity: string; department: string; course_code: string; author: string; isbn: string; edition: string; publisher: string; brand: string }

const defaults = (l?: Listing): Partial<Values> => (l ? {
  kind: l.kind, category_id: l.category_id ?? '', title: l.title, description: l.description, condition: l.condition, price: l.price, quantity: String(l.quantity), department: l.department ?? '',
  course_code: l.course_code ?? '', author: l.author ?? '', isbn: l.isbn ?? '', edition: l.edition ?? '', publisher: l.publisher ?? '', brand: l.brand ?? '',
} : { kind: 'book', condition: 'good', quantity: '1' });

/** /app/listings/:id/edit and /shop/listings/:id/edit. */
export function EditListing() {
  const { id } = useParams();
  const query = useQuery({ queryKey: ['listing', id, 'edit'], queryFn: async () => (await api.get<Listing>(`/listings/${id}`)).data, refetchOnWindowFocus: false });
  return <QueryState query={query} loading={<Loading rows={3} className="h-32" />}>{(l) => <SellForm key={l.id} listing={l} />}</QueryState>;
}

/** A new item, or (with `listing`) changes to one of mine. Used by students and shops. */
export function SellForm({ listing }: { listing?: Listing } = {}) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const me = useAuth((s) => s.me)!;
  const cats = useCategories().data ?? [];
  const local = useLocalName();
  const [inst, setInst] = useState<string | null>(listing ? listing.institution_id : me.profile?.institution_id ?? null);
  const [area, setArea] = useState(listing?.area_id ?? '');
  const [err, setErr] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [createdId, setCreatedId] = useState<string | null>(null); // set once published, so a retry only re-sends photos
  const [sent, setSent] = useState(0);
  const qc = useQueryClient();
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<Values>({ defaultValues: defaults(listing) });
  const kind = watch('kind');
  /** One request per photo, in the chosen order. Uploaded photos leave the list, so a retry continues where it stopped. */
  const uploadPhotos = async (id: string) => {
    let left = photos;
    setSent(0);
    for (const photo of photos) {
      const fd = new FormData();
      fd.set('file', photo.file);
      await api.post(`/listings/${id}/images`, fd, { timeout: 120_000 });
      URL.revokeObjectURL(photo.url);
      left = left.filter((p) => p.id !== photo.id);
      setPhotos(left);
      setSent((n) => n + 1);
    }
  };
  const onSubmit = async (v: Values) => {
    setErr('');
    try {
      if (listing) {
        const { kind: _kind, ...rest } = v; // the type of an item never changes
        const empty = Object.fromEntries((['author', 'isbn', 'edition', 'publisher', 'brand', 'department', 'course_code', 'category_id'] as const).map((k) => [k, v[k] || null]));
        await api.patch(`/listings/${listing.id}`, { ...rest, ...empty, quantity: Number(v.quantity), institution_id: inst, area_id: area || null });
        for (const key of ['listing', 'my-listings', 'latest', 'by-category', 'browse']) void qc.invalidateQueries({ queryKey: [key] });
        toast.success(t('listing.saved'));
        nav(me.account_type === 'shop' ? '/shop/listings' : '/app/listings');
        return;
      }
      let id = createdId;
      if (!id) {
        const body = { ...v, price: v.price, quantity: Number(v.quantity), category_id: v.category_id || null, institution_id: inst, area_id: area || null, author: v.author || null, isbn: v.isbn || null, edition: v.edition || null, publisher: v.publisher || null, brand: v.brand || null, department: v.department || null, course_code: v.course_code || null };
        id = (await api.post<{ id: string }>('/listings', body)).data.id;
        setCreatedId(id);
      }
      await uploadPhotos(id);
      for (const key of ['listing', 'my-listings', 'latest', 'by-category', 'browse']) void qc.invalidateQueries({ queryKey: [key] });
      nav(`/listing/${id}`);
    } catch (x) {
      setErr(errorMessage(x, t));
    }
  };
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={t(listing ? 'listing.editTitle' : 'listing.create')} />
      <form onSubmit={handleSubmit(onSubmit)} className="card space-y-4 p-4 sm:p-6" noValidate>
        {createdId && !isSubmitting && <Alert action={<Link to={`/listing/${createdId}`} className="link underline">{t('photos.viewListing')}</Link>}>{t('photos.partial')}</Alert>}
        {/* uncontrolled fields keep their values; once published only the photos can still change */}
        <fieldset disabled={!!createdId} className="min-w-0 space-y-4 disabled:opacity-60">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('listing.type')}><Select disabled={!!listing} {...register('kind')}><option value="book">{t('listing.book')}</option><option value="instrument">{t('listing.instrument')}</option></Select></Field>
            <Field label={t('listing.category')}><Select {...register('category_id')}><option value="">{t('common.choose')}</option>{cats.filter((c) => c.parent_id && c.kind === kind).map((c) => <option key={c.id} value={c.id}>{local(c)}</option>)}</Select></Field>
          </div>
          <Field label={t('listing.title')} error={errors.title && t('listing.titleRequired')}><Input {...register('title', { required: true, minLength: 3 })} /></Field>
          <Field label={t('listing.description')}><Textarea {...register('description')} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('listing.condition')}><Select {...register('condition')}>{['new', 'like_new', 'good', 'fair'].map((c) => <option key={c} value={c}>{t(`listing.conditions.${c}`)}</option>)}</Select></Field>
            <Field label={`${t('listing.price')} (৳)`} error={errors.price && t('errors.invalid_amount')}><Input type="number" inputMode="decimal" step="0.01" min="1" {...register('price', { required: true, min: 1 })} /></Field>
            <Field label={t('listing.quantity')} hint={listing ? t('listing.stockZeroHint') : undefined} error={errors.quantity && t('errors.invalid_quantity')}><Input type="number" inputMode="numeric" min={listing ? 0 : 1} {...register('quantity', { required: true, min: listing ? 0 : 1 })} /></Field>
          </div>
          {kind === 'book' ? (
            <div className="grid gap-4 sm:grid-cols-2"><Field label={t('listing.author')}><Input {...register('author')} /></Field><Field label={t('listing.isbn')}><Input {...register('isbn')} /></Field><Field label={t('listing.edition')}><Input {...register('edition')} /></Field><Field label={t('listing.publisher')}><Input {...register('publisher')} /></Field></div>
          ) : <Field label={t('listing.brand')}><Input {...register('brand')} /></Field>}
          <Field label={t('listing.forUniversity')}><InstitutionPicker value={inst} onChange={setInst} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('auth.department')}><Input {...register('department')} /></Field>
            <Field label={t('listing.course')}><Input {...register('course_code')} /></Field>
            <Field label={t('listing.area')}><DistrictSelect value={area} onChange={setArea} /></Field>
          </div>
        </fieldset>
        <div>
          <p className="label">{t('photos.title')}</p>
          {listing ? <ListingPhotos listingId={listing.id} initial={listing.images} /> : <PhotoPicker photos={photos} onChange={setPhotos} disabled={isSubmitting} />}
        </div>
        {isSubmitting && createdId && photos.length > 0 && <p className="text-center text-sm text-muted-fg" role="status">{t('photos.uploading', { n: num(sent + 1), total: num(sent + photos.length) })}</p>}
        {err && <Alert tone="danger">{err}</Alert>}
        <Button size="lg" className="w-full" loading={isSubmitting}>{listing ? t('listing.saveChanges') : createdId ? t('photos.retry') : t('listing.create')}</Button>
      </form>
    </div>
  );
}
