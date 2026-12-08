// @vitest-environment jsdom
/** What a delivery account is told while it cannot work yet: the admin's reason, and a way forward. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { OnboardingPage } from './AccountTypePages';
import { LoginPage } from './AuthPages';

const server = setupServer(
  http.get('*/api/v1/auth/config', () => HttpResponse.json({ captcha: 'disabled', turnstile_site_key: null, email_otp_minutes: 10, registration_hours: 48 })),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => { server.resetHandlers(); useAuth.setState({ me: null }); });
afterAll(() => server.close());

const courier = (over: Partial<Me>) => useAuth.setState({ me: { id: 'c', account_type: 'delivery', status: 'pending_kyc', approval_status: 'pending', ...over } as Me });
const kyc = (over: object) => server.use(http.get('*/api/v1/kyc/status', () => HttpResponse.json({ account_status: 'pending_kyc', kyc_status: null, reject_reason: null, deadline: null, approval_reason: null, ...over })));

describe('delivery onboarding', () => {
  it('a reopened account sees why the last NID was refused and can send it again', async () => {
    courier({});
    kyc({ kyc_status: 'rejected', reject_reason: 'Photo is blurred' });
    renderApp(<OnboardingPage />);
    expect(await screen.findByText(/Photo is blurred/)).toBeTruthy();
    expect(screen.getByLabelText('NID number', { exact: false })).toBeTruthy();
  });

  it('a refused application shows the reason', async () => {
    courier({ status: 'active', approval_status: 'rejected' });
    kyc({ account_status: 'active', kyc_status: 'approved', approval_reason: 'Base area is unclear' });
    renderApp(<OnboardingPage />);
    expect(await screen.findByText(/Base area is unclear/)).toBeTruthy();
  });
});

describe('a closed delivery account at sign-in', () => {
  it('is told why, and where to ask', async () => {
    server.use(http.post('*/api/v1/auth/login', () => HttpResponse.json({ detail: { code: 'account_closed', message: 'NID rejected: Photo is blurred' } }, { status: 403 })));
    const user = userEvent.setup();
    renderApp(<LoginPage type="delivery" />);
    await user.type(screen.getByLabelText('Email', { exact: false }), 'karim@gmail.com');
    await user.type(screen.getByLabelText('Password', { exact: false, selector: 'input' }), 'Aa1aaaaaaaaa');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(/Photo is blurred/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ask the admin to reopen it' }).getAttribute('href')).toBe('/help');
  });
});
