// @vitest-environment jsdom
/** "New delivery requests" is a courier's choice only, and it never goes by email. */
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { useAuth, type Me } from '@/store/auth';
import { renderApp, setupDom } from '@/test/setup';
import { NOTIFY_EVENTS, NotificationSettingsPage } from './NotificationSettingsPage';

const preferences = Object.fromEntries(NOTIFY_EVENTS.map((e) => [e, { email: true, push: true }]));
const server = setupServer(
  http.get('*/api/v1/notifications/preferences', () => HttpResponse.json({ preferences })),
  http.get('*/api/v1/notifications/push/config', () => HttpResponse.json({ enabled: false, public_key: null })),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const signedIn = (account_type: Me['account_type']) => useAuth.setState({ me: { id: 'me', account_type } as Me });

describe('notification settings', () => {
  it('offers new delivery requests to a courier, by push only', async () => {
    signedIn('delivery');
    renderApp(<NotificationSettingsPage />);
    expect(await screen.findByRole('checkbox', { name: /^New delivery requests/ })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'New delivery requests: Email' })).toBeNull();
  });

  it('does not show it to other accounts', async () => {
    signedIn('user');
    renderApp(<NotificationSettingsPage />);
    expect(await screen.findByRole('checkbox', { name: 'NID result: Email' })).toBeTruthy();
    expect(screen.queryByText('New delivery requests')).toBeNull();
  });
});
