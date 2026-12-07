import { clsx } from 'clsx';
import { useTranslation } from 'react-i18next';
import manifest from '@/lib/photos.json';

export interface PhotoInfo { width: number; height: number; widths: number[]; dominant: string; alt: { en: string; bn: string } }
const PHOTOS = manifest as Record<string, PhotoInfo>;

const srcset = (id: string, widths: number[], ext: 'avif' | 'webp') => widths.map((w) => `/images/${id}-${w}.${ext} ${w}w`).join(', ');

/**
 * A licensed photo from `public/images` (made by `scripts/make-images.py`, credited in `public/credits.json`).
 * AVIF first, WebP after; the box has its final shape from the first paint (no layout shift) and the photo's dominant
 * colour until it arrives. Below the fold it loads lazily; the hero passes `priority`.
 * Never for listings, avatars or reviews: those come from users. `decorative` gives `alt=""`.
 */
export function Photo({ id, sizes = '100vw', priority, decorative, className, imgClassName }: { id: string; sizes?: string; priority?: boolean; decorative?: boolean; className?: string; imgClassName?: string }) {
  const { i18n } = useTranslation();
  const p = PHOTOS[id];
  if (!p) return null;
  const alt = decorative ? '' : p.alt[i18n.language === 'en' ? 'en' : 'bn'];
  const mid = p.widths[Math.min(1, p.widths.length - 1)];
  return (
    <picture className={clsx('block overflow-hidden', className)} style={{ aspectRatio: `${p.width} / ${p.height}`, backgroundColor: p.dominant }}>
      <source type="image/avif" srcSet={srcset(id, p.widths, 'avif')} sizes={sizes} />
      <source type="image/webp" srcSet={srcset(id, p.widths, 'webp')} sizes={sizes} />
      <img
        src={`/images/${id}-${mid}.webp`}
        width={p.width}
        height={p.height}
        alt={alt}
        aria-hidden={decorative || undefined}
        loading={priority ? 'eager' : 'lazy'}
        decoding={priority ? 'sync' : 'async'}
        fetchPriority={priority ? 'high' : 'auto'}
        className={clsx('h-full w-full object-cover', imgClassName)}
      />
    </picture>
  );
}
