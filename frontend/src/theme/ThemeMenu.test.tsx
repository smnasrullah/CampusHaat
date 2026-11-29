// @vitest-environment jsdom
/** The theme menu: three choices at the button, keyboard and mouse, saved here and on the account. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ThemeToggle } from '@/components/shared';
import { useAuth, type Me } from '@/store/auth';
import { renderApp, setupDom } from '@/test/setup';
import { ThemeProvider } from './ThemeProvider';

const patched: unknown[] = [];
const server = setupServer(http.patch('*/api/v1/me', async ({ request }) => { patched.push(await request.json()); return HttpResponse.json({}); }));
const me = (theme: string, id = 'u1') => ({ id, profile: { theme } }) as unknown as Me;

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => { localStorage.clear(); document.documentElement.className = ''; useAuth.setState({ me: null }); patched.length = 0; });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const setup = () => {
  const user = userEvent.setup();
  renderApp(<ThemeProvider><ThemeToggle /><p>outside</p></ThemeProvider>);
  return { user, button: screen.getByRole('button', { name: /^Theme:/ }) };
};
const items = () => screen.getAllByRole('menuitemradio');
const dark = () => document.documentElement.classList.contains('dark');

describe('theme menu', () => {
  it('opens a menu of exactly three choices with the active one checked', async () => {
    const { user, button } = setup();
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await user.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(items().map((i) => [i.textContent, i.getAttribute('aria-checked')])).toEqual([['Light', 'false'], ['Dark', 'false'], ['System', 'true']]);
  });

  it('applies and stores a choice, closes and returns focus', async () => {
    const { user, button } = setup();
    await user.click(button);
    await user.click(screen.getByRole('menuitemradio', { name: 'Dark' }));
    expect(dark()).toBe(true);
    expect(localStorage.getItem('ch-theme')).toBe('dark');
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(patched).toEqual([]); // signed out: nothing to save on a server
  });

  it('closes on Escape and on an outside click without changing anything', async () => {
    const { user, button } = setup();
    await user.click(button);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button));
    await user.click(button);
    await user.click(screen.getByText('outside'));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(localStorage.getItem('ch-theme')).toBeNull();
  });

  it('moves with arrows, Home and End and chooses with Enter', async () => {
    const { user, button } = setup();
    button.focus();
    await user.keyboard('{Enter}');
    const focused = async (name: string) => waitFor(() => expect(document.activeElement?.textContent).toBe(name));
    await focused('System'); // opens on the active choice
    await user.keyboard('{ArrowDown}');
    await focused('Light'); // wraps
    await user.keyboard('{ArrowUp}');
    await focused('System');
    await user.keyboard('{Home}');
    await focused('Light');
    await user.keyboard('{End}');
    await focused('System');
    await user.keyboard('{Home}{ArrowDown}{Enter}');
    expect(dark()).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});

describe('theme on the account', () => {
  it('saves a choice made while signed in', async () => {
    localStorage.setItem('ch-theme-sync', 'ok');
    useAuth.setState({ me: me('system') });
    const { user, button } = setup();
    await user.click(button);
    await user.click(screen.getByRole('menuitemradio', { name: 'Dark' }));
    await waitFor(() => expect(patched).toEqual([{ theme: 'dark' }]));
    await waitFor(() => expect(localStorage.getItem('ch-theme-sync')).toBe('ok'));
  });

  it('takes the account theme on a device with no choice of its own', async () => {
    setup();
    act(() => useAuth.setState({ me: me('dark') }));
    await waitFor(() => expect(dark()).toBe(true));
    expect(localStorage.getItem('ch-theme')).toBe('dark');
    expect(patched).toEqual([]);
  });

  it('keeps a choice made before signing in, and saves it to the account', async () => {
    const { user, button } = setup();
    await user.click(button);
    await user.click(screen.getByRole('menuitemradio', { name: 'Dark' }));
    act(() => useAuth.setState({ me: me('system') }));
    await waitFor(() => expect(patched).toEqual([{ theme: 'dark' }]));
    expect(dark()).toBe(true);
  });

  it('follows another device once this one is in step', async () => {
    localStorage.setItem('ch-theme', 'dark');
    localStorage.setItem('ch-theme-sync', 'ok');
    setup();
    act(() => useAuth.setState({ me: me('light') }));
    await waitFor(() => expect(dark()).toBe(false));
    expect(patched).toEqual([]);
  });
});
