// @vitest-environment jsdom
/** CSV in and out: nothing is written before the check, and a file with a bad row cannot be sent. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { ShopImport } from './Import';

const sent: { path: string; key: string | null }[] = [];
const note = (request: Request) => sent.push({ path: new URL(request.url).pathname.replace('/api/v1', ''), key: request.headers.get('Idempotency-Key') });
const server = setupServer(
  http.post('*/api/v1/shop/import/preview', ({ request }) => { note(request); return HttpResponse.json({ create: 2, update: 1, unchanged: 3, errors: [] }); }),
  http.post('*/api/v1/shop/import', ({ request }) => { note(request); return HttpResponse.json({ create: 2, update: 1, unchanged: 3, errors: [] }); }),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => { server.resetHandlers(); sent.length = 0; });
afterAll(() => server.close());

const choose = async (user: ReturnType<typeof userEvent.setup>) =>
  user.upload(screen.getByLabelText('CSV file'), new File(['id,title\n'], 'items.csv', { type: 'text/csv' }));

describe('import', () => {
  it('checks the file first and imports only when asked, once per file', async () => {
    const user = userEvent.setup();
    renderApp(<ShopImport />);
    expect(screen.queryByRole('button', { name: /^Import/ })).toBeNull();
    await choose(user);
    expect(await screen.findByText('2 new items')).toBeTruthy();
    expect(screen.getByText('1 item changed')).toBeTruthy();
    expect(sent.map((s) => s.path)).toEqual(['/shop/import/preview']);
    await user.click(screen.getByRole('button', { name: 'Import 3 items' }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual(['/shop/import/preview', '/shop/import']));
    expect(sent[1].key).toBeTruthy();
    expect(await screen.findByText(/New items are paused/)).toBeTruthy();
  });

  it('lists each bad row in words and offers no import', async () => {
    server.use(http.post('*/api/v1/shop/import/preview', () => HttpResponse.json({ create: 1, update: 0, unchanged: 0, errors: [{ row: 4, column: 'price', code: 'invalid' }, { row: 5, column: 'quantity', code: 'stock_changed' }] })));
    const user = userEvent.setup();
    renderApp(<ShopImport />);
    await choose(user);
    expect(await screen.findByText('This value is not accepted.')).toBeTruthy();
    expect(screen.getByText(/Sold or returned since you downloaded/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Import/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Download error report' })).toBeTruthy();
  });

  it('says why a file was refused', async () => {
    server.use(http.post('*/api/v1/shop/import/preview', () => HttpResponse.json({ detail: { code: 'csv_unreadable' } }, { status: 400 })));
    const user = userEvent.setup();
    renderApp(<ShopImport />);
    await choose(user);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/CSV UTF-8/)).toBeTruthy();
  });
});
