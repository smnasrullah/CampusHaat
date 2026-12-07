// @vitest-environment jsdom
/** Dashboard building blocks: count-up with and without motion, trend line, chart card empty state. */
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Inbox } from 'lucide-react';
import { setReduceEffects } from '@/lib/effects';
import { setLanguage } from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { ChartCard } from './ChartCard';
import { KpiCard } from './KpiCard';
import { Sparkline } from './Sparkline';

setupDom();
afterEach(() => { setReduceEffects(false); void setLanguage('en'); vi.useRealTimers(); });

describe('KpiCard', () => {
  it('lets the trend drop under the caption on a narrow card instead of squeezing the caption to one word a line (Phase 19-5)', () => {
    setReduceEffects(true);
    renderApp(<KpiCard label="Sales" value={60} hint="0 finished orders" series={[0, 1, 2]} trendLabel="Sales trend" />);
    const row = screen.getByText('0 finished orders').parentElement!;
    expect(row.className).toContain('flex-wrap');
    expect(screen.getByText('0 finished orders').className).toContain('min-w-24'); // the caption keeps a readable width of its own
  });

  it('shows the number at once when effects are reduced', () => {
    setReduceEffects(true);
    renderApp(<KpiCard label="Active orders" value={12} />);
    expect(screen.getAllByText('12').length).toBeGreaterThan(0);
  });

  it('counts up from zero to the number when effects are on', async () => {
    setReduceEffects(false);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    renderApp(<KpiCard label="Signups" value={40} />);
    const visible = () => document.querySelector('[aria-hidden="true"]')?.textContent;
    expect(Number(visible())).toBeLessThan(40);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(visible()).toBe('40');
  });

  it('gives a screen reader the final number once, in the reader’s digits', async () => {
    await setLanguage('bn');
    setReduceEffects(true);
    renderApp(<KpiCard label="অর্ডার" value={12} />);
    expect(document.querySelector('.sr-only')?.textContent).toBe('১২');
  });

  it('is a link when it has somewhere to go, and a skeleton while loading', () => {
    renderApp(<KpiCard label="Orders" value={3} to="/admin/orders" />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/admin/orders');
    renderApp(<KpiCard label="Loading one" loading />);
    expect(document.querySelector('.skeleton')).toBeTruthy();
  });

  it('shows text values as they are (money, hours)', () => {
    renderApp(<KpiCard label="GMV" value="৳1,200" />);
    expect(screen.getByText('৳1,200')).toBeTruthy();
  });
});

describe('Sparkline', () => {
  it('is an image with its own text and a line through the points', () => {
    renderApp(<Sparkline values={[1, 4, 2, 8]} label="Last 4 days: 1, 4, 2, 8" />);
    const svg = screen.getByRole('img', { name: /last 4 days/i });
    expect(svg.querySelectorAll('path').length).toBe(2);
  });

  it('draws a dashed baseline when there is nothing to show', () => {
    renderApp(<Sparkline values={[0, 0, 0]} label="No data" />);
    const svg = screen.getByRole('img', { name: 'No data' });
    expect(svg.querySelector('line')).toBeTruthy();
    expect(svg.querySelector('path')).toBeNull();
  });
});

describe('ChartCard', () => {
  it('shows the chart, or a designed empty state in its place', () => {
    const { unmount } = renderApp(<ChartCard title="Sales"><p>the chart</p></ChartCard>);
    expect(screen.getByRole('heading', { name: 'Sales' })).toBeTruthy();
    expect(screen.getByText('the chart')).toBeTruthy();
    unmount();
    renderApp(<ChartCard title="Sales" empty emptyIcon={Inbox} emptyTitle="No sales yet" emptyHint="Sales appear here."><p>the chart</p></ChartCard>);
    expect(screen.getByText('No sales yet')).toBeTruthy();
    expect(screen.queryByText('the chart')).toBeNull();
  });
});
