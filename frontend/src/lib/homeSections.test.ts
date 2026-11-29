/** Which chips and which sections the home page shows. */
import { describe, expect, it } from 'vitest';
import type { Category, CategorySection } from './api';
import { chipCategories, visibleSections } from './homeSections';

const cat = (id: string, parent_id: string | null = null): Category => ({ id, slug: id, parent_id, kind: 'book', name_en: id, name_bn: id });
const categories = [cat('books'), cat('medical', 'books'), cat('law', 'books'), cat('instruments'), cat('calculators', 'instruments')];
const section = (id: string, total: number): CategorySection => ({ category: categories.find((c) => c.id === id)!, total, items: [] });
// as the API sends them: busiest first
const sections = [section('books', 3), section('medical', 3), section('instruments', 2), section('calculators', 1)];
const ids = (list: CategorySection[]) => list.map((s) => s.category.id);

describe('visibleSections', () => {
  it('"All" shows each listing once: child sections, and a parent only for listings filed directly under it', () => {
    expect(ids(visibleSections(sections, null))).toEqual(['medical', 'instruments', 'calculators']);
  });
  it('a parent chip shows its children, plus itself when it has listings of its own', () => {
    expect(ids(visibleSections(sections, categories[0]))).toEqual(['medical']);
    expect(ids(visibleSections(sections, categories[3]))).toEqual(['instruments', 'calculators']);
  });
  it('a child chip shows only that child, and nothing when it is empty', () => {
    expect(ids(visibleSections(sections, categories[1]))).toEqual(['medical']);
    expect(visibleSections(sections, categories[2])).toEqual([]);
  });
});

describe('chipCategories', () => {
  it('top-level categories, then children that have listings, busiest first', () => {
    expect(chipCategories(categories, sections, null).map((c) => c.id)).toEqual(['books', 'instruments', 'medical', 'calculators']);
  });
  it('keeps the chosen category even when it is empty', () => {
    expect(chipCategories(categories, sections, categories[2]).map((c) => c.id)).toEqual(['books', 'instruments', 'medical', 'calculators', 'law']);
  });
  it('on browse, without counts: the children of the chosen family', () => {
    expect(chipCategories(categories, undefined, categories[1]).map((c) => c.id)).toEqual(['books', 'instruments', 'medical', 'law']);
  });
});
