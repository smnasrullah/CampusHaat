// @vitest-environment jsdom
/** Only a student / teacher account has a wishlist and a cart: another type asks the server for neither (a 403 per page view otherwise, Phase 19-5). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupDom } from '@/test/setup';
import { useAuth, type AccountType, type Me } from '@/store/auth';
import { useCart, useWishlist } from './saved';

const me = (account_type: AccountType): Me => ({
  id: 'u1', email: 'a@example.com', phone: '01700000000', full_name: 'Mina', username: null, status: 'active', account_type, approval_status: 'approved',
  must_change_password: false, kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0,
});
const asked: string[] = [];
const server = setupServer(
  http.get('*/api/v1/wishlist', () => { asked.push('wishlist'); return HttpResponse.json([]); }),
  http.get('*/api/v1/cart', () => { asked.push('cart'); return HttpResponse.json([]); }),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => { asked.length = 0; });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const wrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;

describe('wishlist and cart', () => {
  it.each<AccountType>(['delivery', 'shop', 'admin'])('are not asked for by a %s account', async (type) => {
    useAuth.setState({ me: me(type), token: 't', ready: true });
    const w = renderHook(() => useWishlist(), { wrapper: wrap });
    const c = renderHook(() => useCart(), { wrapper: wrap });
    await new Promise((r) => setTimeout(r, 50));
    expect(w.result.current.fetchStatus).toBe('idle');
    expect(c.result.current.fetchStatus).toBe('idle');
    expect(asked).toEqual([]);
  });

  it('are asked for by a student / teacher account', async () => {
    useAuth.setState({ me: me('user'), token: 't', ready: true });
    renderHook(() => useWishlist(), { wrapper: wrap });
    renderHook(() => useCart(), { wrapper: wrap });
    await waitFor(() => expect([...asked].sort()).toEqual(['cart', 'wishlist']));
  });
});
