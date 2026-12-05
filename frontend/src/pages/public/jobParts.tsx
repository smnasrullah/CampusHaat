/** Shared by the members' job board and the visitors' one. */
import { useTranslation } from 'react-i18next';
import { DistrictSelect, InstitutionPicker } from '@/components/shared';
import { Button, Field, Input, Select } from '@/components/ui';
import { taka } from '@/i18n';

export const budget = (p: { budget_min: string | null; budget_max: string | null }) =>
  p.budget_min || p.budget_max ? `${p.budget_min ? taka(p.budget_min) : ''}${p.budget_min && p.budget_max ? ' – ' : ''}${p.budget_max ? taka(p.budget_max) : ''}` : '—';

export const NO_FILTERS = { q: '', post_type: '', institution_id: '', area_id: '', min_budget: '', max_budget: '', sort: '' };
export type Filters = typeof NO_FILTERS;

/** `district`: members only (a guest answer does not say where a post is). */
export function JobFilterFields({ f, set, sort, sorts, clear, district }: { f: Filters; set: (k: keyof Filters, v: string) => void; sort: string; sorts: string[]; clear: () => void; district?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('common.search')}><Input type="search" maxLength={100} value={f.q} onChange={(e) => set('q', e.target.value)} /></Field>
      <Field label={t('jobs.kind')}><Select value={f.post_type} onChange={(e) => set('post_type', e.target.value)}><option value="">{t('common.all')}</option>{['job', 'task', 'project'].map((x) => <option key={x} value={x}>{t(`jobs.type.${x}`)}</option>)}</Select></Field>
      <Field label={t('listing.forUniversity')}><InstitutionPicker value={f.institution_id || null} onChange={(id) => set('institution_id', id ?? '')} placeholder={t('listing.allUniversities')} /></Field>
      {district && <Field label={t('listing.area')}><DistrictSelect value={f.area_id} onChange={(v) => set('area_id', v)} allLabel={t('listing.allAreas')} /></Field>}
      <Field label={t('jobs.minBudget')}><Input type="number" min={0} value={f.min_budget} onChange={(e) => set('min_budget', e.target.value)} /></Field>
      <Field label={t('jobs.maxBudget')}><Input type="number" min={0} value={f.max_budget} onChange={(e) => set('max_budget', e.target.value)} /></Field>
      <Field label={t('common.sortBy')}><Select value={sort} onChange={(e) => set('sort', e.target.value)}>{sorts.map((s) => <option key={s} value={s}>{t(`jobs.sort.${s}`)}</option>)}</Select></Field>
      <div className="flex items-end"><Button variant="ghost" onClick={clear}>{t('listing.clear')}</Button></div>
    </>
  );
}
