// @vitest-environment jsdom
/** The trail above a page names where it is, and the counts sit on the page that has the work. */
import { screen } from '@testing-library/react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { Crumbs } from './Crumbs';
import { navConfig } from './navConfig';

setupDom();
const at = (path: string) => renderApp(<Routes><Route path="/" element={<Navigate to={path} replace />} /><Route path="*" element={<Crumbs config={navConfig.user} title="My account" />} /></Routes>);

describe('crumbs', () => {
  it('call an edit page an edit page', () => {
    at('/app/listings/1/edit');
    expect(screen.getByText('Edit')).toBeTruthy();
    expect(screen.queryByText('Details')).toBeNull();
  });

  it('put a sold order under Sales orders', () => {
    at('/app/sales/5');
    expect(screen.getByRole('link', { name: 'Sales orders' })).toBeTruthy();
  });
});

describe('menu counts', () => {
  it('put orders to accept on Sales orders and orders to pay on My orders', () => {
    const items = navConfig.user.groups.flatMap((g) => g.items);
    expect(items.find((i) => i.to === '/app/sales')?.badge).toBe('sales');
    expect(items.find((i) => i.to === '/app/orders')?.badge).toBe('orders');
  });
});

describe('the numbers behind them', () => {
  it('count what the buyer must do on My orders and what the seller must do on Sales orders', async () => {
    const { userBadges } = await import('./useNavCounts');
    expect(userBadges({ to_accept: 2, to_pay: 1, to_choose_courier: 1 })).toEqual({ orders: 2, sales: 2 });
    expect(userBadges(undefined)).toEqual({ orders: 0, sales: 0 });
  });
});
