// @vitest-environment jsdom
/** Settings: one page with six tabs (one h1, the tab's heading under it), old addresses forward, chat privacy and
 *  blocked people on the Privacy tab, language and theme on Appearance. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PageHeader } from '@/components/ui';
import i18n, { setLanguage } from '@/i18n';
import { useAuth, type Me } from '@/store/auth';
import { setupDom } from '@/test/setup';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { AppearancePage, PrivacyPage, SettingsLayout } from '.';
import { SettingsMoved } from './moved';
import { SETTINGS_TABS } from './tabs';

const ME = { id: 'u1', full_name: 'A', account_type: 'user', status: 'active' } as Me;
let settings = { read_receipts: true, show_online: true, show_typing: true, show_last_seen: true };
const puts: object[] = [];
const server = setupServer(
  http.get('*/api/v1/me/chat-settings', () => HttpResponse.json(settings)),
  http.put('*/api/v1/me/chat-settings', async ({ request }) => {
    const body = (await request.json()) as Partial<typeof settings>;
    puts.push(body);
    settings = { ...settings, ...body };
    return HttpResponse.json(settings);
  }),
  http.get('*/api/v1/blocks', () => HttpResponse.json([{ user_id: 'b1', name: 'Rafi' }])),
  http.all('*/api/v1/*', () => HttpResponse.json({})),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => { puts.length = 0; settings = { read_receipts: true, show_online: true, show_typing: true, show_last_seen: true }; useAuth.setState({ me: ME, token: 't', ready: true }); });
afterEach(() => server.resetHandlers());
afterAll(() => { server.close(); void setLanguage('en'); });

const Where = () => { const l = useLocation(); return <p data-testid="where">{l.pathname + l.search}</p>; };
function show(path: string, page: ReactNode = <PageHeader title="Tab heading" />) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/app/settings" element={<SettingsLayout />}>
              <Route path="privacy" element={<PrivacyPage />} />
              <Route path="appearance" element={<AppearancePage />} />
              <Route path="*" element={page} />
            </Route>
            <Route path="/app/profile" element={<SettingsMoved to="/app/settings/profile" />} />
          </Routes>
          <Where />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('the settings page', () => {
  it('has six tabs, marks the current one, and one h1 with the tab heading under it', () => {
    show('/app/settings/security');
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(SETTINGS_TABS.map((s) => `/app/settings/${s.slug}`));
    expect(within(nav).getByRole('link', { name: 'Security' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Settings']);
    expect(screen.getByRole('heading', { level: 2, name: 'Tab heading' })).toBeTruthy();
  });

  it('an old address forwards to its tab, keeping the query', () => {
    show('/app/profile?from=mail');
    expect(screen.getByTestId('where').textContent).toBe('/app/settings/profile?from=mail');
  });
});

describe('the Privacy tab', () => {
  it('has the four chat privacy switches; turning one off saves it (and it works both ways, said in its help)', async () => {
    const user = userEvent.setup();
    show('/app/settings/privacy');
    const typing = await screen.findByRole('switch', { name: 'Show when I am typing' });
    expect(screen.getAllByRole('switch')).toHaveLength(4);
    await user.click(typing);
    await waitFor(() => expect(puts.at(-1)).toMatchObject({ show_typing: false }));
    await waitFor(() => expect((screen.getByRole('switch', { name: 'Show when I am typing' }) as HTMLInputElement).checked).toBe(false));
  });

  it('lists the people I blocked', async () => {
    show('/app/settings/privacy');
    expect(await screen.findByText('Rafi')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unblock' })).toBeTruthy();
  });
});

describe('the Appearance tab', () => {
  it('switches the language and the theme', async () => {
    const user = userEvent.setup();
    show('/app/settings/appearance', null);
    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect((screen.getByRole('radio', { name: 'Dark' }) as HTMLInputElement).checked).toBe(true);
    expect(localStorage.getItem('ch-theme')).toBe('dark');
    await user.click(screen.getByRole('radio', { name: 'বাংলা' }));
    await waitFor(() => expect(i18n.language).toBe('bn'));
    expect((screen.getByRole('radio', { name: 'বাংলা' }) as HTMLInputElement).checked).toBe(true);
  });
});
