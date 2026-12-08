// @vitest-environment jsdom
/** Long forms survive a reload; what is private to other people (invitations) is never written down. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NewPost } from '@/pages/public/JobsPages';
import { SellForm } from '@/pages/user/SellForm';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';

const server = setupServer(http.all('*/api/v1/*', () => HttpResponse.json([])));
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => { localStorage.clear(); useAuth.setState({ me: { id: 'u1', account_type: 'user', status: 'active' } as Me, token: 't', ready: true }); });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const title = () => screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement;

describe('drafts', () => {
  it('keeps a job post across a reload, until it is discarded', async () => {
    const user = userEvent.setup();
    const first = renderApp(<NewPost />);
    await user.type(title(), 'Need a LaTeX typist');
    await waitFor(() => expect(JSON.stringify(localStorage)).toContain('Need a LaTeX typist'));
    first.unmount();
    renderApp(<NewPost />);
    expect(title().value).toBe('Need a LaTeX typist');
    await user.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(title().value).toBe('');
    expect(JSON.stringify(localStorage)).not.toContain('LaTeX');
  });

  it('is forgotten on sign-out and never shown to the next person', async () => {
    const user = userEvent.setup();
    const first = renderApp(<NewPost />);
    await user.type(title(), 'Private plan');
    await waitFor(() => expect(JSON.stringify(localStorage)).toContain('Private plan'));
    first.unmount();
    useAuth.getState().clear();
    expect(JSON.stringify(localStorage)).not.toContain('Private plan');
  });
});

describe('the sell form', () => {
  it('keeps what was typed across a reload', async () => {
    const user = userEvent.setup();
    const first = renderApp(<SellForm />);
    await user.type(title(), 'Organic chemistry, 8th edition');
    await waitFor(() => expect(JSON.stringify(localStorage)).toContain('Organic chemistry'));
    first.unmount();
    renderApp(<SellForm />);
    expect(title().value).toBe('Organic chemistry, 8th edition');
    expect(screen.getByRole('button', { name: 'Discard draft' })).toBeTruthy();
  });
});

describe('a session that runs out', () => {
  it('keeps the draft for the same person only', async () => {
    const user = userEvent.setup();
    const first = renderApp(<NewPost />);
    await user.type(title(), 'Half written');
    first.unmount();
    const me = useAuth.getState().me!;
    useAuth.getState().expire();
    useAuth.setState({ me: { ...me, id: 'u2' }, token: 't' });
    const other = renderApp(<NewPost />);
    expect(title().value).toBe('');
    other.unmount();
    useAuth.setState({ me, token: 't' });
    renderApp(<NewPost />);
    expect(title().value).toBe('Half written');
  });
});

describe('a restored category', () => {
  it('shows once the categories have loaded', async () => {
    server.use(http.get('*/api/v1/categories', async () => {
      await delay(50);
      return HttpResponse.json([{ id: 'c1', parent_id: 'p', kind: 'book', name_en: 'Medical books', name_bn: 'মেডিকেল বই', slug: 'medical' }]);
    }));
    localStorage.setItem('ch-draft:u1:sell', JSON.stringify({ values: { kind: 'book', category_id: 'c1', title: 'Gray' } }));
    renderApp(<SellForm />);
    await screen.findByRole('option', { name: 'Medical books' });
    expect((screen.getByRole('combobox', { name: 'Category' }) as HTMLSelectElement).value).toBe('c1');
  });
});
