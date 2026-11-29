/** Which category chips and which sections to show. The API returns every category that has listings, parents
 *  included; these rules keep a listing from appearing twice on one screen. */
import type { Category, CategorySection } from './api';

/** `active` = the chosen chip, null for "All". Sections keep the API's order (busiest first). */
export function visibleSections(sections: CategorySection[], active: Category | null): CategorySection[] {
  const own = (s: CategorySection) => {
    const inChildren = sections.filter((x) => x.category.parent_id === s.category.id).reduce((n, x) => n + x.total, 0);
    return s.category.parent_id !== null || s.total > inChildren; // a parent only adds something if listings sit on it
  };
  if (!active) return sections.filter(own);
  if (active.parent_id) return sections.filter((s) => s.category.id === active.id);
  return sections.filter((s) => (s.category.id === active.id || s.category.parent_id === active.id) && own(s));
}

/** Top-level categories first; then, with counts (home), the children that have listings, or, without (browse), the
 *  children of the chosen family. The chosen category is always among them. */
export function chipCategories(categories: Category[], sections: CategorySection[] | undefined, active: Category | null): Category[] {
  const top = categories.filter((c) => !c.parent_id);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const children = sections
    ? sections.filter((s) => s.category.parent_id).map((s) => byId.get(s.category.id) ?? s.category)
    : categories.filter((c) => active && c.parent_id === (active.parent_id ?? active.id));
  const chips = [...top, ...children];
  return active && !chips.some((c) => c.id === active.id) ? [...chips, active] : chips;
}
