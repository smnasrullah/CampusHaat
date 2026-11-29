import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, errorMessage, type InviteBody, type UserLookup } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { Badge, Button, Field, Input } from './ui';

const MAX_SKILLS = 20;

export function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/12 py-1 pl-3 pr-1 text-xs font-medium text-primary">
      <span className="truncate">{label}</span>
      <button type="button" className="grid h-5 w-5 shrink-0 place-items-center rounded-full hover:bg-primary/20" onClick={onRemove} aria-label={`${t('common.remove')}: ${label}`}><X className="h-3 w-3" /></button>
    </span>
  );
}

/** Skills as chips, with suggestions taken from public posts. Enter or comma adds what is typed. */
export function SkillInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 250);
  const suggestions = useQuery({ queryKey: ['skills', q], enabled: q.length > 0, queryFn: async () => (await api.get<string[]>('/skills', { params: { q, limit: 8 } })).data });
  const has = (s: string) => value.some((v) => v.toLowerCase() === s.toLowerCase());
  const add = (raw: string) => {
    const s = raw.trim().slice(0, 40);
    if (s && !has(s) && value.length < MAX_SKILLS) onChange([...value, s]);
    setText('');
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(text); }
  };
  const open = text.trim() ? (suggestions.data ?? []).filter((s) => !has(s)) : [];
  return (
    <Field label={t('jobs.skillsLabel')} hint={t('jobs.skillsHint')}>
      <div className="space-y-2">
        {value.length > 0 && <div className="flex flex-wrap gap-2">{value.map((s) => <Chip key={s} label={s} onRemove={() => onChange(value.filter((v) => v !== s))} />)}</div>}
        <Input aria-label={t('jobs.skillsLabel')} autoComplete="off" value={text} maxLength={40} onChange={(e) => setText(e.target.value.replace(',', ''))} onKeyDown={key} onBlur={() => add(text)} />
        {open.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {open.map((s) => (
              // mouse down, not click: the input's blur would otherwise add the half-typed text first
              <li key={s}><button type="button" className="rounded-full border border-border px-3 py-1 text-xs hover:border-primary hover:text-primary" onMouseDown={(e) => { e.preventDefault(); add(s); }}>+ {s}</button></li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
}

/** One invitation at a time, by username (checked here, so a typo shows at once) or by email address. */
export function InviteField({ onAdd, busy }: { onAdd: (invite: InviteBody, label: string) => unknown; busy?: boolean }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [checking, setChecking] = useState(false);
  const add = async () => {
    const v = text.trim();
    if (!v) return;
    setErr('');
    setChecking(true);
    try {
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) await onAdd({ email: v }, v);
      else {
        const { data } = await api.get<UserLookup>('/user-lookup', { params: { username: v } });
        await onAdd({ username: data.username }, `${data.name} (@${data.username})`);
      }
      setText('');
    } catch (x) {
      setErr(errorMessage(x, t));
    } finally {
      setChecking(false);
    }
  };
  return (
    <Field label={t('jobs.invite.field')} hint={t('jobs.invite.hint')} error={err}>
      <div className="flex gap-2">
        <Input aria-label={t('jobs.invite.field')} value={text} autoCapitalize="none" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} />
        <Button type="button" variant="secondary" loading={checking || busy} disabled={text.trim().length < 3} onClick={() => void add()}>{t('common.add')}</Button>
      </div>
    </Field>
  );
}

export function PostStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const tone = status === 'open' ? 'success' : status === 'in_progress' ? 'primary' : status === 'completed' ? 'muted' : 'danger';
  return <Badge tone={tone}>{t(`jobs.status.${status}`, { defaultValue: status })}</Badge>;
}
