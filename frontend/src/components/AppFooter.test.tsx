// @vitest-environment jsdom
/** The footer on every screen: the feedback link (words, never the address), the Report to admin button, the credit. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type AccountType, type Me } from '@/store/auth';
import { AppFooter } from './AppFooter';

const FORM = 'https://forms.gle/LjoZQFhrdVNw5hfCA';
const NAMES = 'S. M. Nasrullah Hamim, Mst Tamanna Akter Hira';
const me = (account_type: AccountType): Me => ({
  id: 'u1', email: 'a@example.com', phone: '01700000000', full_name: 'Mina', username: null, status: 'active', account_type, approval_status: null,
  must_change_password: false, kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0,
});
const server = setupServer(http.get('*/api/v1/public/config', () => HttpResponse.json({ feedback_form_url: FORM })));

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => useAuth.setState({ me: null, token: null, ready: true }));
afterEach(() => { server.resetHandlers(); return setLanguage('en'); });
afterAll(() => server.close());

describe('the feedback link', () => {
  it('is the words "Google Form", opens a new tab safely, and never prints the address', async () => {
    renderApp(<AppFooter />);
    const link = await screen.findByRole('link', { name: /Google Form/ });
    expect(link.textContent).toBe('Give feedback · Google Form');
    expect(link.getAttribute('href')).toBe(FORM);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toMatch(/noopener/);
    expect(link.getAttribute('rel')).toMatch(/noreferrer/);
    expect(document.body.textContent).not.toContain('forms.gle');
    expect(document.body.textContent).not.toContain('https://');
  });

  it('says so in Bangla', async () => {
    await setLanguage('bn');
    renderApp(<AppFooter />);
    expect((await screen.findByRole('link', { name: /Google Form/ })).textContent).toBe('মতামত দিন · Google Form');
  });

  it('is left out when the server has none, and when it cannot be asked', async () => {
    server.use(http.get('*/api/v1/public/config', () => HttpResponse.json({ feedback_form_url: null })));
    const first = renderApp(<AppFooter />);
    expect(await screen.findByText(new RegExp(NAMES))).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Google Form/ })).toBeNull();
    first.unmount();
    server.use(http.get('*/api/v1/public/config', () => new HttpResponse(null, { status: 503 })));
    renderApp(<AppFooter />);
    expect(await screen.findByText(new RegExp(NAMES))).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Google Form/ })).toBeNull();
  });
});

describe('the theme menu', () => {
  it('is there when asked for, opens with three choices, and is left out otherwise', async () => {
    const first = renderApp(<AppFooter />);
    expect(await screen.findByText(new RegExp(NAMES))).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Theme:/ })).toBeNull();
    first.unmount();
    renderApp(<AppFooter theme />);
    await userEvent.click(screen.getByRole('button', { name: /^Theme:/ }));
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
  });
});

describe('the credit', () => {
  it('names both makers exactly, in English and in Bangla', async () => {
    const first = renderApp(<AppFooter />);
    expect(await screen.findByText(`Made by ${NAMES}`)).toBeTruthy();
    first.unmount();
    await setLanguage('bn');
    renderApp(<AppFooter />);
    expect(await screen.findByText(`তৈরি করেছেন ${NAMES}`)).toBeTruthy();
  });

  it('has a heart that is decoration only and moves through a class the reduced-motion rule switches off', () => {
    renderApp(<AppFooter />);
    const heart = document.querySelector('footer svg.heart-beat');
    expect(heart).not.toBeNull();
    expect(heart!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Report to admin', () => {
  it.each<AccountType>(['user', 'delivery', 'shop'])('is offered to a %s account', async (type) => {
    useAuth.setState({ me: me(type), token: 't' });
    renderApp(<AppFooter />);
    expect(await screen.findByRole('button', { name: 'Report to admin' })).toBeTruthy();
  });

  it('is offered to a guest too, who is then asked to log in', async () => {
    const user = userEvent.setup();
    renderApp(<AppFooter />);
    await user.click(await screen.findByRole('button', { name: 'Report to admin' }));
    expect(await screen.findByRole('dialog', { name: 'Report to admin' })).toBeTruthy();
    expect(await screen.findByText('Log in to report')).toBeTruthy();
  });

  it('is not offered to an admin, who answers reports from the Inbox', async () => {
    useAuth.setState({ me: me('admin'), token: 't' });
    renderApp(<AppFooter />);
    expect(await screen.findByText(new RegExp(NAMES))).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Report to admin' })).toBeNull();
  });
});
