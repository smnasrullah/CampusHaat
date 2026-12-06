import { Bookmark, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input, Popover } from '@/components/ui';

interface Saved<V> { name: string; value: V }
const MAX = 10;
const load = <V,>(key: string): Saved<V>[] => { try { return JSON.parse(localStorage.getItem(`ch-views:${key}`) ?? '[]') as Saved<V>[]; } catch { return []; } };
const store = <V,>(key: string, list: Saved<V>[]) => { try { localStorage.setItem(`ch-views:${key}`, JSON.stringify(list)); } catch { /* private mode: for this visit only */ } };

/** Named filter + sort presets for a table, kept in this browser only (no account data, nothing sent anywhere). */
export function SavedViews<V>({ storageKey, current, onApply }: { storageKey: string; current: V; onApply: (v: V) => void }) {
  const { t } = useTranslation();
  const [list, setList] = useState<Saved<V>[]>(() => load<V>(storageKey));
  const [name, setName] = useState('');
  const save = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim().slice(0, 30);
    if (!n) return;
    const next = [{ name: n, value: current }, ...list.filter((x) => x.name !== n)].slice(0, MAX);
    setList(next); store(storageKey, next); setName('');
  };
  const remove = (n: string) => { const next = list.filter((x) => x.name !== n); setList(next); store(storageKey, next); };
  return (
    <Popover label={t('dash.views.title')} placement="bottom-start" trigger={<button type="button" className="btn btn-secondary btn-sm"><Bookmark className="h-4 w-4" aria-hidden />{t('dash.views.title')}</button>}>
      {(close) => (
        <div className="w-72 max-w-full space-y-3 p-2">
          {list.length ? (
            <ul className="space-y-1">
              {list.map((v) => (
                <li key={v.name} className="flex items-center gap-1">
                  <button type="button" className="min-h-10 flex-1 truncate rounded-ui-sm px-2 text-left text-sm font-medium hover:bg-muted" onClick={() => { onApply(v.value); close(); }}>{v.name}</button>
                  <button type="button" className="icon-btn !h-10 !w-10" onClick={() => remove(v.name)} aria-label={t('dash.views.remove', { name: v.name })}><Trash2 className="h-4 w-4" aria-hidden /></button>
                </li>
              ))}
            </ul>
          ) : <p className="px-2 text-sm text-muted-fg">{t('dash.views.none')}</p>}
          <form onSubmit={save} className="flex gap-2 border-t border-border pt-3">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} aria-label={t('dash.views.name')} placeholder={t('dash.views.name')} />
            <Button size="sm" disabled={!name.trim()}>{t('common.save')}</Button>
          </form>
        </div>
      )}
    </Popover>
  );
}
