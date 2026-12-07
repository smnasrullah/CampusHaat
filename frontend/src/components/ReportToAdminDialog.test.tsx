// @vitest-environment jsdom
/** The "Report to admin" box: guests are asked to log in, members pick a category and write, the server's answers are shown. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '@/i18n';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { ReportToAdminDialog } from './ReportToAdminDialog';

const member: Me = {
  id: 'u1', email: 'a@example.com', phone: '01700000000', full_name: 'Mina', username: null, status: 'active', account_type: 'user', approval_status: null,
  must_change_password: false, kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0,
};
const TEXT = 'I paid with bKash but the order still says unpaid.';
const sent: Record<string, unknown>[] = [];
const ok = () => http.post('*/api/v1/support/reports', async ({ request }) => {
  sent.push((await request.json()) as Record<string, unknown>);
  return HttpResponse.json({ id: 'r1', conversation_id: 'c1', category: 'payment', status: 'open', created_at: '2026-12-06T10:00:00Z' }, { status: 201 });
});
const server = setupServer(ok());

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => { sent.length = 0; useAuth.setState({ me: member, token: 't', ready: true }); });
afterEach(() => { server.resetHandlers(); return setLanguage('en'); });
afterAll(() => server.close());

const open = () => renderApp(<ReportToAdminDialog open onClose={() => {}} />);
const sendButton = () => screen.getByRole('button', { name: 'Send to admin' }) as HTMLButtonElement;
const box = () => screen.getByRole('textbox', { name: 'Your message' }) as HTMLTextAreaElement;

describe('a guest', () => {
  it('is asked to log in and sees no form', async () => {
    useAuth.setState({ me: null, token: null, ready: true });
    open();
    expect(await screen.findByText('Log in to report')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Log in' }).getAttribute('href')).toMatch(/^\/login/);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(sent).toHaveLength(0);
  });
});

describe('a member', () => {
  it('chooses a category among six, writes, watches the counter, and sends', async () => {
    const user = userEvent.setup();
    open();
    const chips = within(screen.getByRole('group', { name: 'What is it about?' })).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['Bug', 'Payment', 'Delivery', 'Account', 'Abuse', 'Other']);
    expect(sendButton().disabled).toBe(true);
    await user.type(box(), TEXT);
    expect(screen.getByText(`${TEXT.length} / 1500`)).toBeTruthy();
    expect(sendButton().disabled).toBe(true); // still no category
    await user.click(screen.getByRole('button', { name: 'Payment' }));
    expect(screen.getByRole('button', { name: 'Payment' }).getAttribute('aria-pressed')).toBe('true');
    expect(sendButton().disabled).toBe(false);
    await user.click(sendButton());
    expect(await screen.findByText(/Sent\. The admins' reply will arrive in your messages\./)).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ category: 'payment', text: TEXT });
    expect(sent[0]).not.toHaveProperty('screenshot_url'); // empty means none
    expect(String(sent[0].client_msg_id)).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(screen.getByRole('link', { name: 'Open messages' }).getAttribute('href')).toBe('/app/messages?c=c1');
  });

  it('cannot send fewer than 10 characters', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Bug' }));
    await user.type(box(), 'too short');
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
  });

  it('may add a screenshot link, which must be https', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Bug' }));
    await user.type(box(), TEXT);
    await user.type(screen.getByLabelText('Screenshot link'), 'http://example.org/a.png');
    expect(await screen.findByText('The screenshot link must be a plain https:// address.')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    await user.clear(screen.getByLabelText('Screenshot link'));
    await user.type(screen.getByLabelText('Screenshot link'), 'https://example.org/a.png');
    await user.click(sendButton());
    await screen.findByText(/Sent\./);
    expect(sent[0]).toMatchObject({ screenshot_url: 'https://example.org/a.png' });
  });

  it.each([
    [409, 'report_duplicate', 'You already sent this report.'],
    [429, 'rate_limited', 'Too many requests. Slow down.'],
  ])('is told what the server said (%s %s) and keeps the words', async (status, code, words) => {
    server.use(http.post('*/api/v1/support/reports', () => HttpResponse.json({ detail: { code, message: code } }, { status })));
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Other' }));
    await user.type(box(), TEXT);
    await user.click(sendButton());
    expect((await screen.findByRole('alert')).textContent).toContain(words);
    expect(box().value).toBe(TEXT);
  });

  it('reads in Bangla', async () => {
    await setLanguage('bn');
    open();
    expect(screen.getByRole('button', { name: 'পেমেন্ট' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'অ্যাডমিনকে পাঠান' })).toBeTruthy();
  });
});
