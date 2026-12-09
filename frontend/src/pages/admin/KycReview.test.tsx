// @vitest-environment jsdom
/** NID split view: j / k move through the queue, a asks before approving, r goes to the reason, and typing never triggers a key. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { AdminKyc } from './KycReview';

const ADMIN: Me = {
  id: 'a1', email: 'admin@gmail.com', phone: '017', full_name: 'Admin', username: null, status: 'active', account_type: 'admin', approval_status: null, must_change_password: false,
  kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0, email_verified: true,
};
const ROWS = [
  { id: 'k1', user_id: 'u1', full_name: 'Rahim Uddin', name_on_nid: 'Rahim Uddin', submitted_at: '2026-12-01T10:00:00Z', account_type: 'delivery' },
  { id: 'k2', user_id: 'u2', full_name: 'Karim Shop', name_on_nid: 'Karim Hossain', submitted_at: '2026-12-02T10:00:00Z', account_type: 'shop' },
];
const posts: string[] = [];
const server = setupServer(
  http.get('*/api/v1/admin/kyc', () => HttpResponse.json(ROWS)),
  http.get('*/api/v1/admin/kyc/:id', ({ params }) => {
    const r = ROWS.find((x) => x.id === params.id)!;
    return HttpResponse.json({ name_on_nid: r.name_on_nid, nid: '1999999999999', dob: '2001-05-17', user: { full_name: r.full_name, email: 'x@gmail.com', phone: '01700000000' }, files: {} });
  }),
  http.post('*/api/v1/admin/kyc/:id/:action', ({ params }) => { posts.push(`${params.action} ${params.id}`); return HttpResponse.json({}); }),
);
setupDom();
beforeAll(() => { server.listen({ onUnhandledFrame: 'error' }); });
beforeEach(() => {
  window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia; // a wide screen
  useAuth.setState({ me: ADMIN, token: 'tok' });
});
afterEach(() => { server.resetHandlers(); posts.length = 0; });
afterAll(() => server.close());

const pressed = () => within(screen.getByRole('list', { name: 'NID verification queue' })).getAllByRole('button', { pressed: true }).map((b) => b.textContent?.match(/Rahim Uddin|Karim Shop/)?.[0]);

describe('the NID split view', () => {
  it('opens the first in the queue and shows its form beside the list', async () => {
    renderApp(<AdminKyc />);
    const review = await screen.findByRole('region', { name: 'Review NID' });
    expect(await within(review).findByText('1999999999999')).toBeTruthy();
    expect(pressed()).toEqual(['Rahim Uddin']);
  });

  it('j and k move the selection and the form follows', async () => {
    const user = userEvent.setup();
    renderApp(<AdminKyc />);
    await screen.findByText('1999999999999');
    await user.keyboard('j');
    await waitFor(() => expect(pressed()).toEqual(['Karim Shop']));
    expect(await within(screen.getByRole('region', { name: 'Review NID' })).findByText('Karim Hossain')).toBeTruthy();
    await user.keyboard('j'); // the end: stays
    expect(pressed()).toEqual(['Karim Shop']);
    await user.keyboard('k');
    await waitFor(() => expect(pressed()).toEqual(['Rahim Uddin']));
  });

  it('a asks first, and only the answer approves', async () => {
    const user = userEvent.setup();
    renderApp(<AdminKyc />);
    await screen.findByText('1999999999999');
    await user.keyboard('a');
    const ask = await screen.findByRole('dialog', { name: 'Approve Rahim Uddin?' });
    expect(posts).toEqual([]);
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(posts).toEqual([]);
    await user.keyboard('a');
    await user.click(within(await screen.findByRole('dialog', { name: 'Approve Rahim Uddin?' })).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(posts).toEqual(['approve k1']));
  });

  it('r puts the cursor in the reason box and nothing typed there moves the queue or approves', async () => {
    const user = userEvent.setup();
    renderApp(<AdminKyc />);
    await screen.findByText('1999999999999');
    await user.keyboard('r');
    const reason = screen.getByRole('textbox', { name: /Reason for rejection/ });
    await waitFor(() => expect(document.activeElement).toBe(reason));
    expect((reason as HTMLTextAreaElement).value).toBe(''); // the key itself was not typed
    await user.type(reason, 'jaka blurred');
    expect(pressed()).toEqual(['Rahim Uddin']);
    expect(posts).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(posts).toEqual(['reject k1']));
  });
});

describe('queue filters', () => {
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const fresh = [
    { ...ROWS[0], id: 'k3', full_name: 'New Courier', submitted_at: ago(2) },
    { ...ROWS[1], id: 'k4', full_name: 'Old Shop', submitted_at: ago(4 * 24) },
  ];
  const names = () => within(screen.getByRole('list', { name: 'NID verification queue' })).getAllByRole('button').map((b) => b.textContent?.match(/New Courier|Old Shop/)?.[0]);

  it('filters by account type and by age, and shows each age', async () => {
    server.use(http.get('*/api/v1/admin/kyc', () => HttpResponse.json(fresh)));
    const user = userEvent.setup();
    renderApp(<AdminKyc />);
    await screen.findByText('2 hours ago');
    expect(screen.getByText('4 days ago')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Shop' }));
    expect(names()).toEqual(['Old Shop']);
    await user.click(screen.getAllByRole('button', { name: 'All' })[0]);
    await user.click(screen.getByRole('button', { name: 'Over 3 days' }));
    expect(names()).toEqual(['Old Shop']);
  });

  it('asks the server for decided submissions', async () => {
    const asked: (string | null)[] = [];
    server.use(http.get('*/api/v1/admin/kyc', ({ request }) => { asked.push(new URL(request.url).searchParams.get('view')); return HttpResponse.json([]); }));
    const user = userEvent.setup();
    renderApp(<AdminKyc />);
    await user.click(await screen.findByRole('tab', { name: 'Decided' }));
    await waitFor(() => expect(asked).toContain('decided'));
  });
});

describe('the review beside the NID', () => {
  it('shows what the account typed beside the NID, a name mismatch and duplicate warnings', async () => {
    server.use(http.get('*/api/v1/admin/kyc/:id', () => HttpResponse.json({
      name_on_nid: 'Karim Hossain', nid: '1999999999999', dob: '2001-05-17', user: { full_name: 'Karim Shop', email: 'x@gmail.com', phone: '01700000000' }, files: {},
      account: { shop_name: 'Karim Store', address: 'Road 7, Dhanmondi', area: { id: 'a1', name_en: 'Dhanmondi', name_bn: 'ধানমন্ডি' } },
      name_matches: false,
      warnings: [{ kind: 'other_type', account_type: 'delivery', status: 'approved', submitted_at: '2026-11-01T10:00:00Z', user_id: 'u9', account_status: 'blocked' }],
    })));
    renderApp(<AdminKyc />);
    const review = await screen.findByRole('region', { name: 'Review NID' });
    expect(await within(review).findByText('Karim Store')).toBeTruthy();
    expect(within(review).getByText('Road 7, Dhanmondi')).toBeTruthy();
    expect(within(review).getByText('Names differ')).toBeTruthy();
    expect(within(review).getAllByRole('status').some((s) => /Delivery partner/.test(s.textContent ?? ''))).toBe(true);
  });
});

describe('opening a decided NID', () => {
  const DECIDED = [{ ...ROWS[0], status: 'approved', reviewed_at: '2026-12-03T10:00:00Z' }];
  it('asks why before the NID is fetched, and sends the reason', async () => {
    const opened: (string | null)[] = [];
    server.use(
      http.get('*/api/v1/admin/kyc', ({ request }) => HttpResponse.json(new URL(request.url).searchParams.get('view') === 'decided' ? DECIDED : ROWS)),
      http.get('*/api/v1/admin/kyc/:id', ({ request }) => {
        opened.push(new URL(request.url).searchParams.get('reason'));
        return HttpResponse.json({ name_on_nid: 'Rahim Uddin', nid: '1999999999999', dob: '2001-05-17', user: { full_name: 'Rahim Uddin', email: 'x@gmail.com', phone: '01700000000' }, files: {} });
      }),
    );
    const user = userEvent.setup();
    renderApp(<AdminKyc />);
    await screen.findByRole('region', { name: 'Review NID' });
    await waitFor(() => expect(opened.length).toBe(1)); // the pending one opens straight away
    opened.length = 0;
    await user.click(screen.getByRole('tab', { name: 'Decided' }));
    await user.click(await screen.findByRole('button', { name: /Rahim Uddin/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Why are you opening this?' });
    expect(opened).toEqual([]);
    await user.type(within(dialog).getByRole('textbox'), 'Courier appeals the decision');
    await user.click(within(dialog).getByRole('button', { name: 'Open the NID' }));
    await waitFor(() => expect(opened).toEqual(['Courier appeals the decision']));
  });
});

describe('a decided NID once opened', () => {
  it('cannot be approved or rejected again, shows its decision, and the reason fits the API', async () => {
    server.use(
      http.get('*/api/v1/admin/kyc', ({ request }) => HttpResponse.json(new URL(request.url).searchParams.get('view') === 'decided' ? [{ ...ROWS[0], status: 'approved', reviewed_at: '2026-12-03T10:00:00Z' }] : ROWS)),
      http.get('*/api/v1/admin/kyc/:id', () => HttpResponse.json({ name_on_nid: 'Rahim Uddin', nid: '1999999999999', dob: '2001-05-17', status: 'approved', user: { full_name: 'Rahim Uddin', email: 'x@gmail.com', phone: '01700000000' }, files: {} })),
    );
    const user = userEvent.setup();
    renderApp(<AdminKyc />);
    await screen.findByRole('region', { name: 'Review NID' });
    await user.click(screen.getByRole('tab', { name: 'Decided' }));
    await user.click(await screen.findByRole('button', { name: /Rahim Uddin/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Why are you opening this?' });
    expect(within(dialog).getByRole('textbox').getAttribute('maxlength')).toBe('200');
    await user.type(within(dialog).getByRole('textbox'), 'Courier appeals the decision');
    await user.click(within(dialog).getByRole('button', { name: 'Open the NID' }));
    const review = await screen.findByRole('region', { name: 'Review NID' });
    expect(await within(review).findAllByText('Rahim Uddin', { selector: 'dd' })).not.toHaveLength(0);
    expect(within(review).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(review).queryByRole('button', { name: 'Reject' })).toBeNull();
    expect(within(review).getByText('Approved')).toBeTruthy();
  });
});

describe('the NID photos', () => {
  it('turn a quarter at a time', async () => {
    URL.createObjectURL = (() => 'blob:x') as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    server.use(
      http.get('*/api/v1/admin/kyc/:id', () => HttpResponse.json({ name_on_nid: 'Rahim Uddin', nid: '1999999999999', dob: '2001-05-17', user: { full_name: 'Rahim Uddin', email: 'x@gmail.com', phone: '01700000000' }, files: { front: '/admin/kyc/k1/file/front?reason=verification', back: null, selfie: null } })),
      http.get('*/api/v1/admin/kyc/:id/file/:which', () => new HttpResponse(new Blob(['x'], { type: 'image/png' }))),
    );
    const user = userEvent.setup();
    renderApp(<AdminKyc />);
    const img = await screen.findByRole('img', { name: 'NID front photo' });
    await user.click(screen.getByRole('button', { name: 'Rotate' }));
    expect(img.style.transform).toBe('rotate(90deg)');
    await user.click(screen.getByRole('button', { name: 'Rotate' }));
    expect(img.style.transform).toBe('rotate(180deg)');
  });
});
