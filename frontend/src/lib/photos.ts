// Client-side mirror of the server limits (services/listing_images.py, core/images.py). The server stays authoritative.
export const MAX_PHOTOS = 6;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export type PhotoError = 'invalid_image' | 'file_too_large' | 'too_many_images';

/** Which of the newly chosen files fit; `error` is the first reason one was left out. */
export function addPhotos<F extends { type: string; size: number }>(files: F[], already: number): { accepted: F[]; error: PhotoError | null } {
  const accepted: F[] = [];
  let error: PhotoError | null = null;
  for (const file of files) {
    const problem: PhotoError | null = !PHOTO_TYPES.includes(file.type) ? 'invalid_image'
      : file.size > MAX_PHOTO_BYTES ? 'file_too_large'
        : already + accepted.length >= MAX_PHOTOS ? 'too_many_images' : null;
    if (problem) error ??= problem;
    else accepted.push(file);
  }
  return { accepted, error };
}

export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
