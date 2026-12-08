// @vitest-environment jsdom
/** The student's own account: photo, university and department, deactivate and ask for deletion. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProfilePage } from '@/pages/user/UserPages';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { LeaveAccount } from './LeaveAccount';

const me = {
  id: 'u1', email: 'a@gmail.com', phone: '01700000000', full_name: 'Mina Akter', username: null, status: 'active', account_type: 'user',
  profile: { profession: 'student', institution_id: null, department: 'Physics', bio: null, skills: [], language: 'en', theme: 'system', avatar_url: '/api/v1/media/avatars/a/b.webp' },
} as unknown as Me;

const bodies: Record<string, unknown> = {};
const server = setupServer(
  http.patch('*/api/v1/me', async ({ request }) => { bodies.patch = await request.json(); return HttpResponse.json(me); }),
  http.delete('*/api/v1/me/avatar', () => { bodies.removed = true; return HttpResponse.json(me); }),
  http.get('*/api/v1/me/verification', () => HttpResponse.json({ methods: [{ key: 'totp', enabled: true, enrolled: true }], email_verified: true, backup_codes_left: 8 })),
  http.post('*/api/v1/me/deactivate', () => HttpResponse.json({ detail: { code: 'account_has_open_business', message: 'orders, money' } }, { status: 409 })),
  http.post('*/api/v1/me/delete-request', async ({ request }) => { bodies.deletion = await request.json(); return new HttpResponse(null, { status: 204 }); }),
  http.all('*/api/v1/*', () => HttpResponse.json(me)),
);
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => useAuth.setState({ me, token: 't', ready: true }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const code = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
  const boxes = await within(dialog).findAllByRole('textbox');
  await user.click(boxes[0]);
  await user.paste('123456');
};

describe('my profile', () => {
  it('saves the department and removes the photo', async () => {
    const user = userEvent.setup();
    renderApp(<ProfilePage />);
    const field = screen.getByRole('textbox', { name: 'Department' });
    await user.clear(field);
    await user.type(field, 'Pharmacy');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bodies.patch).toMatchObject({ department: 'Pharmacy' }));
    expect(bodies.patch).not.toHaveProperty('institution_id'); // unchanged: not sent
    await user.click(screen.getByRole('button', { name: 'Remove photo' }));
    await waitFor(() => expect(bodies.removed).toBe(true));
  });
});

describe('leaving', () => {
  it('says what is still open when the account cannot be deactivated', async () => {
    const user = userEvent.setup();
    renderApp(<LeaveAccount />);
    await user.click(screen.getByRole('button', { name: 'Deactivate account' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Password'), 'secret-password');
    await code(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate now' }));
    expect(await within(dialog).findByText(/orders/i, { selector: 'li' })).toBeTruthy();
    expect(within(dialog).getByText(/money/i, { selector: 'li' })).toBeTruthy();
  });

  it('sends a deletion request with the password and a code', async () => {
    const user = userEvent.setup();
    renderApp(<LeaveAccount />);
    await user.click(screen.getByRole('button', { name: 'Ask to delete account' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Password'), 'secret-password');
    await code(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(bodies.deletion).toEqual({ password: 'secret-password', proof_method: 'totp', code: '123456' }));
  });
});
