import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { Skeleton } from './ui';

/** An image behind authentication: fetched with the access token, shown from a temporary object URL. */
export function PrivateImage({ path, alt, className, onClick }: { path: string; alt: string; className?: string; onClick?: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    let gone = false;
    setUrl(null);
    setFailed(false);
    api.get(path, { responseType: 'blob' })
      .then((r) => { if (!gone) { objectUrl = URL.createObjectURL(r.data as Blob); setUrl(objectUrl); } })
      .catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [path]);
  if (failed) return <p className="text-xs text-danger">{t('errors.file_not_found')}</p>;
  if (!url) return <Skeleton className="h-32 w-44" />;
  const img = <img src={url} alt={alt} className={className} />;
  return onClick ? <button type="button" onClick={onClick} aria-label={alt} className="block">{img}</button> : img;
}
