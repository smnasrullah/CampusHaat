import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight, ImagePlus, X } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { num } from '@/i18n';
import { api, errorMessage, type ListingImage } from '@/lib/api';
import { addPhotos, moveItem, PHOTO_TYPES, MAX_PHOTOS } from '@/lib/photos';
import { Alert } from './ui';

export interface PickedPhoto { id: string; file: File; url: string }

const iconButton = 'icon-btn disabled:cursor-not-allowed disabled:opacity-35';

/** Local photo picker for the sell form: drop or browse, preview, reorder (drag or arrows), remove. The first photo is the cover. */
export function PhotoPicker({ photos, onChange, disabled }: { photos: PickedPhoto[]; onChange: (p: PickedPhoto[]) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const [problem, setProblem] = useState('');
  const [over, setOver] = useState(false);
  const dragged = useRef<number | null>(null);
  const latest = useRef(photos);
  latest.current = photos;
  useEffect(() => () => latest.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const add = (files: FileList | null) => {
    if (!files?.length || disabled) return;
    const { accepted, error } = addPhotos(Array.from(files), photos.length);
    setProblem(error ? t(`errors.${error}`) : '');
    onChange([...photos, ...accepted.map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }))]);
  };
  const remove = (p: PickedPhoto) => {
    URL.revokeObjectURL(p.url);
    setProblem('');
    onChange(photos.filter((x) => x.id !== p.id));
  };
  const move = (from: number, to: number) => onChange(moveItem(photos, from, to));

  // files from the desktop and our own tiles are both "drags": only react to files on the drop zone
  const hasFiles = (e: DragEvent) => dragged.current === null && e.dataTransfer.types.includes('Files');

  return (
    <div className="space-y-3">
      <label
        className={clsx('flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors focus-within:border-primary', over ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/60', (disabled || photos.length >= MAX_PHOTOS) && 'pointer-events-none opacity-55')}
        onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(false); add(e.dataTransfer.files); } }}
      >
        <ImagePlus className="h-7 w-7 text-primary" aria-hidden />
        <span className="text-sm font-medium">{t('photos.drop')}</span>
        <span className="text-xs text-muted-fg">{t('photos.hint', { max: num(MAX_PHOTOS) })}</span>
        <input type="file" multiple accept={PHOTO_TYPES.join(',')} className="sr-only" disabled={disabled || photos.length >= MAX_PHOTOS} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </label>
      {problem && <Alert tone="danger">{problem}</Alert>}
      {photos.length > 0 && (
        <>
          <p className="text-xs text-muted-fg" aria-live="polite">{t('photos.count', { n: num(photos.length), max: num(MAX_PHOTOS) })} · {t('photos.reorderHint')}</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {photos.map((p, i) => (
              <li
                key={p.id}
                draggable={!disabled}
                onDragStart={(e) => { dragged.current = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.id); }}
                onDragEnd={() => { dragged.current = null; }}
                onDragOver={(e) => { if (dragged.current !== null) e.preventDefault(); }}
                onDrop={(e) => { if (dragged.current !== null) { e.preventDefault(); move(dragged.current, i); dragged.current = null; } }}
                className={clsx('overflow-hidden rounded-xl border border-border bg-card', !disabled && 'cursor-grab')}
              >
                <div className="relative aspect-[4/3] bg-muted">
                  <img src={p.url} alt={t('photos.alt', { n: num(i + 1) })} width={480} height={360} draggable={false} className="h-full w-full object-contain" />
                  {i === 0 && <span className="absolute left-2 top-2 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-fg">{t('photos.cover')}</span>}
                </div>
                <div className="flex justify-between p-1">
                  <button type="button" className={iconButton} disabled={disabled || i === 0} onClick={() => move(i, i - 1)} aria-label={t('photos.moveEarlier', { n: num(i + 1) })}><ChevronLeft className="h-4 w-4" /></button>
                  <button type="button" className={clsx(iconButton, 'text-danger')} disabled={disabled} onClick={() => remove(p)} aria-label={t('photos.remove', { n: num(i + 1) })}><X className="h-4 w-4" /></button>
                  <button type="button" className={iconButton} disabled={disabled || i === photos.length - 1} onClick={() => move(i, i + 1)} aria-label={t('photos.moveLater', { n: num(i + 1) })}><ChevronRight className="h-4 w-4" /></button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** The photos of an item already posted: add, reorder, remove. Each change is saved at once. */
export function ListingPhotos({ listingId, initial }: { listingId: string; initial: ListingImage[] }) {
  const { t } = useTranslation();
  const [images, setImages] = useState(initial);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const url = `/listings/${listingId}/images`;
  const change = async (work: () => Promise<void>) => {
    setProblem('');
    setBusy(true);
    try { await work(); } catch (x) { setProblem(errorMessage(x, t)); } finally { setBusy(false); }
  };
  const add = (files: FileList | null) => {
    if (!files?.length) return;
    const { accepted, error } = addPhotos(Array.from(files), images.length);
    void change(async () => {
      for (const file of accepted) {
        const form = new FormData();
        form.set('file', file);
        const { data } = await api.post<ListingImage>(url, form, { timeout: 120_000 });
        setImages((old) => [...old, data]);
      }
      if (error) setProblem(t(`errors.${error}`));
    });
  };
  const move = (from: number, to: number) => change(async () => {
    setImages((await api.patch<ListingImage[]>(`${url}/order`, { image_ids: moveItem(images, from, to).map((i) => i.id) })).data);
  });
  const remove = (image: ListingImage) => change(async () => {
    await api.delete(`${url}/${image.id}`);
    setImages((old) => old.filter((i) => i.id !== image.id));
  });
  const full = images.length >= MAX_PHOTOS;
  return (
    <div className="space-y-3">
      {problem && <Alert tone="danger">{problem}</Alert>}
      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-busy={busy}>
          {images.map((image, i) => (
            <li key={image.id} className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="relative aspect-[4/3] bg-muted">
                <img src={image.thumb_url} alt={t('photos.alt', { n: num(i + 1) })} width={480} height={360} className="h-full w-full object-contain" />
                {i === 0 && <span className="absolute left-2 top-2 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-fg">{t('photos.cover')}</span>}
              </div>
              <div className="flex justify-between p-1">
                <button type="button" className={iconButton} disabled={busy || i === 0} onClick={() => void move(i, i - 1)} aria-label={t('photos.moveEarlier', { n: num(i + 1) })}><ChevronLeft className="h-4 w-4" /></button>
                <button type="button" className={clsx(iconButton, 'text-danger')} disabled={busy} onClick={() => void remove(image)} aria-label={t('photos.remove', { n: num(i + 1) })}><X className="h-4 w-4" /></button>
                <button type="button" className={iconButton} disabled={busy || i === images.length - 1} onClick={() => void move(i, i + 1)} aria-label={t('photos.moveLater', { n: num(i + 1) })}><ChevronRight className="h-4 w-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <label className={clsx('btn btn-secondary btn-md cursor-pointer', (busy || full) && 'pointer-events-none opacity-55')}>
        <ImagePlus className="h-4 w-4" aria-hidden />{t('photos.drop')}
        <input type="file" multiple accept={PHOTO_TYPES.join(',')} className="sr-only" disabled={busy || full} onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </label>
      <p className="text-xs text-muted-fg">{t('photos.hint', { max: num(MAX_PHOTOS) })} {t('photos.coverFirst')}</p>
    </div>
  );
}

/** Photo viewer on the listing page. Arrow keys / Home / End work while it (or one of its buttons) has focus. */
export function Gallery({ images, title, empty }: { images: ListingImage[]; title: string; empty: ReactNode }) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(0);
  if (!images.length) return <div className="card grid aspect-[4/3] place-items-center self-start bg-gradient-to-br from-primary/15 via-muted to-accent/15">{empty}</div>;

  const last = images.length - 1;
  const at = Math.min(selected, last);
  const go = (i: number) => setSelected((i + images.length) % images.length);
  const onKey = (e: KeyboardEvent) => {
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    go(next);
  };
  const arrow = 'absolute top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-border bg-card/90 shadow-sm hover:bg-card';

  return (
    <section className="min-w-0 space-y-3 self-start" aria-label={t('photos.gallery')} onKeyDown={onKey}>
      <div className="card relative aspect-[4/3] overflow-hidden bg-muted" tabIndex={0} role="group" aria-label={t('photos.position', { n: num(at + 1), total: num(images.length) })}>
        {/* not lazy: this is the largest thing on screen */}
        <img key={images[at].id} src={images[at].url} fetchPriority="high" alt={`${title} (${t('photos.position', { n: num(at + 1), total: num(images.length) })})`} width={1600} height={1200} className="h-full w-full object-contain" />
        {images.length > 1 && (
          <>
            <button type="button" className={clsx(arrow, 'left-2')} onClick={() => go(at - 1)} aria-label={t('photos.previous')}><ChevronLeft className="h-5 w-5" /></button>
            <button type="button" className={clsx(arrow, 'right-2')} onClick={() => go(at + 1)} aria-label={t('photos.next')}><ChevronRight className="h-5 w-5" /></button>
            <span className="absolute bottom-2 right-2 rounded-full bg-card/90 px-2.5 py-0.5 text-xs" aria-live="polite">{num(at + 1)} / {num(images.length)}</span>
          </>
        )}
      </div>
      {images.length > 1 && (
        <ul className="grid grid-cols-6 gap-2">
          {images.map((img, i) => (
            <li key={img.id}>
              <button type="button" onClick={() => setSelected(i)} aria-current={i === at} aria-label={t('photos.show', { n: num(i + 1) })} className={clsx('block aspect-square w-full overflow-hidden rounded-lg border-2 bg-muted', i === at ? 'border-primary' : 'border-transparent opacity-70 hover:opacity-100')}>
                <img src={img.thumb_url} alt="" width={480} height={480} loading="lazy" className="h-full w-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
