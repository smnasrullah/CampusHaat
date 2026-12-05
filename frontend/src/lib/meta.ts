/** Title, description and link-preview tags of a public page. index.html holds the defaults; leaving restores them. */
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

export interface PageMeta { title?: string; description?: string; image?: string; noindex?: boolean }

function tag(attr: 'name' | 'property', key: string, value: string | undefined): () => void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  const before = el?.content;
  if (value === undefined) return () => {};
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = value;
  return () => { if (before === undefined) el.remove(); else el.content = before; };
}

export function usePageMeta({ title, description, image, noindex }: PageMeta): void {
  const { t } = useTranslation();
  const app = t('app.name');
  useEffect(() => {
    const before = document.title;
    const full = title ? `${title} | ${app}` : before;
    document.title = full;
    const text = description?.replace(/\s+/g, ' ').trim().slice(0, 160) || undefined;
    const undo = [
      tag('name', 'description', text),
      tag('property', 'og:title', full),
      tag('property', 'og:description', text),
      tag('property', 'og:url', location.origin + location.pathname),
      tag('property', 'og:image', image ? new URL(image, location.origin).href : undefined),
      tag('name', 'robots', noindex ? 'noindex' : undefined),
    ];
    return () => { document.title = before; undo.forEach((u) => u()); };
  }, [title, description, image, noindex, app]);
}
