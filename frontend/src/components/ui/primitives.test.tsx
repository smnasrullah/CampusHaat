// @vitest-environment jsdom
/** Phase 17 primitives: prices, ratings, quantity, pages, crumbs, icon buttons and the logo. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShoppingCart } from 'lucide-react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Logo } from '@/components/brand/Logo';
import { setLanguage } from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { Breadcrumb } from './Breadcrumb';
import { IconButton } from './IconButton';
import { Pagination } from './Pagination';
import { Price } from './Price';
import { QuantityStepper } from './QuantityStepper';
import { Rating } from './Rating';

setupDom();
afterEach(() => setLanguage('en'));

describe('Price', () => {
  it('is taka with grouping, in the reader’s digits', async () => {
    const { unmount } = renderApp(<Price value="1450.00" />);
    expect(screen.getByText('৳1,450')).toBeTruthy();
    unmount();
    await setLanguage('bn');
    renderApp(<Price value="1450.00" />);
    expect(screen.getByText('৳১,৪৫০')).toBeTruthy();
  });
});

describe('QuantityStepper', () => {
  function Harness({ max }: { max: number }) {
    const [n, setN] = useState(1);
    return <QuantityStepper value={n} min={1} max={max} onChange={setN} label="Quantity" />;
  }

  it('stops at the maximum and disables +', async () => {
    const user = userEvent.setup();
    renderApp(<Harness max={2} />);
    const plus = screen.getByRole('button', { name: /increase/i });
    await user.click(plus);
    await user.click(plus);
    expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('2');
    expect((plus as HTMLButtonElement).disabled).toBe(true);
  });

  it('reads Bangla digits typed into the box', async () => {
    const user = userEvent.setup();
    renderApp(<Harness max={9} />);
    const box = screen.getByRole('spinbutton');
    await user.clear(box);
    await user.type(box, '৩');
    await user.tab();
    expect((box as HTMLInputElement).value).toBe('3');
  });
});

describe('Rating', () => {
  it('shows nothing without reviews', () => {
    const { container } = renderApp(<Rating value={0} count={0} />);
    expect(container.textContent).toBe('');
  });

  it('is named with the value and the count', () => {
    renderApp(<Rating value={4.5} count={12} />);
    expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/4\.5.*12/);
  });
});

describe('Pagination', () => {
  it('shows at most seven page controls and marks the current page', () => {
    renderApp(<Pagination page={5} pages={20} onPage={() => {}} />);
    const nav = screen.getByRole('navigation');
    expect(nav.querySelectorAll('[data-page]').length).toBeLessThanOrEqual(7);
    expect(screen.getByRole('button', { name: /5/, current: 'page' })).toBeTruthy();
  });

  it('wraps instead of running past a phone (nine 44 px targets are wider than 390 px; Phase 19-5, audit log)', () => {
    renderApp(<Pagination page={5} pages={20} onPage={() => {}} />);
    expect(screen.getByRole('navigation').className).toContain('flex-wrap');
  });
});

describe('Breadcrumb', () => {
  it('marks the last crumb as the current page', () => {
    renderApp(<Breadcrumb items={[{ label: 'Home', to: '/' }, { label: 'Books', to: '/browse' }, { label: 'This book' }]} />);
    expect(screen.getByText('This book').getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Books' })).toBeTruthy();
  });
});

describe('IconButton', () => {
  it('says the count in its name', () => {
    renderApp(<IconButton label="Cart" icon={ShoppingCart} badge={3} />);
    expect(screen.getByRole('button', { name: 'Cart (3)' })).toBeTruthy();
  });

  it('has just the label without a count', () => {
    renderApp(<IconButton label="Cart" icon={ShoppingCart} badge={0} />);
    expect(screen.getByRole('button', { name: 'Cart' })).toBeTruthy();
  });
});

describe('Logo', () => {
  it('is a home link named CampusHaat, also when only the mark shows', () => {
    renderApp(<Logo compact />);
    expect(screen.getByRole('link', { name: 'CampusHaat' }).getAttribute('href')).toBe('/');
  });
});
