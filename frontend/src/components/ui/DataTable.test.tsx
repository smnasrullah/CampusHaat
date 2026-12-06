// @vitest-environment jsdom
/** DataTable: sortable headers with aria-sort, pages, and the keyboard that was already there. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { DataTable } from './DataTable';

setupDom();
interface R { id: string; name: string; n: number }
const rows: R[] = [{ id: '1', name: 'Bravo', n: 20 }, { id: '2', name: 'alpha', n: 3 }, { id: '3', name: 'Charlie', n: 100 }];
const cols = [{ header: 'Name', sort: (r: R) => r.name, cell: (r: R) => r.name }, { header: 'Count', numeric: true, sort: (r: R) => r.n, cell: (r: R) => String(r.n) }, { header: 'Plain', cell: () => 'x' }];
const names = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);

function table(extra: object = {}) {
  window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  return renderApp(<DataTable label="People" rows={rows} rowKey={(r) => r.id} columns={cols} actionsLabel="Actions" {...extra} />);
}

describe('DataTable sorting', () => {
  it('sorts text without caring for case, then numbers as numbers, then backwards, then back to the given order', async () => {
    const user = userEvent.setup();
    table();
    expect(names()).toEqual(['Bravo', 'alpha', 'Charlie']);
    const name = screen.getByRole('columnheader', { name: /Name/ });
    expect(name.getAttribute('aria-sort')).toBe('none');
    await user.click(within(name).getByRole('button'));
    expect(names()).toEqual(['alpha', 'Bravo', 'Charlie']);
    expect(name.getAttribute('aria-sort')).toBe('ascending');
    await user.click(within(screen.getByRole('columnheader', { name: /Count/ })).getByRole('button'));
    expect(names()).toEqual(['alpha', 'Bravo', 'Charlie']); // 3, 20, 100 (not "100" before "3")
    await user.click(within(screen.getByRole('columnheader', { name: /Count/ })).getByRole('button'));
    expect(names()).toEqual(['Charlie', 'Bravo', 'alpha']);
    expect(screen.getByRole('columnheader', { name: /Count/ }).getAttribute('aria-sort')).toBe('descending');
    await user.click(within(screen.getByRole('columnheader', { name: /Count/ })).getByRole('button'));
    expect(names()).toEqual(['Bravo', 'alpha', 'Charlie']);
  });

  it('gives a column without `sort` a plain header', () => {
    table();
    const plain = screen.getByRole('columnheader', { name: 'Plain' });
    expect(within(plain).queryByRole('button')).toBeNull();
    expect(plain.getAttribute('aria-sort')).toBeNull();
  });

  it('reports the order to its owner and shows the one it is given', async () => {
    const user = userEvent.setup();
    const seen: unknown[] = [];
    table({ sort: { col: 'Count', dir: 'desc' }, onSort: (s: unknown) => seen.push(s) });
    expect(names()).toEqual(['Charlie', 'Bravo', 'alpha']);
    await user.click(within(screen.getByRole('columnheader', { name: /Name/ })).getByRole('button'));
    expect(seen).toEqual([{ col: 'Name', dir: 'asc' }]);
  });
});

describe('DataTable pages', () => {
  it('shows one page at a time and moves with the pager', async () => {
    const user = userEvent.setup();
    table({ pageSize: 2 });
    expect(names()).toEqual(['Bravo', 'alpha']);
    await user.click(screen.getByRole('button', { name: /page 2/i }));
    expect(names()).toEqual(['Charlie']);
  });

  it('has no pager when everything fits', () => {
    table({ pageSize: 10 });
    expect(screen.queryByRole('navigation', { name: /pages/i })).toBeNull();
  });
});
