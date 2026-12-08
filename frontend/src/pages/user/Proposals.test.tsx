// @vitest-environment jsdom
/** Both sides of hiring: "Proposals I sent", the counts on my posts, and the poster's shortlist / decline. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { Navigate, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { JobDetail, MyPosts } from '@/pages/public/JobsPages';
import { renderApp, setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { MyProposalsPage } from './MyProposals';

const posting = {
  id: 'p1', poster_id: 'u1', post_type: 'task', visibility: 'public', title: 'Thesis typesetting', description: 'Typeset a forty page thesis in LaTeX.', skills: [],
  budget_type: 'fixed', budget_min: '500', budget_max: '900', deadline: null, status: 'open', team_size: 1, created_at: '2026-12-06T10:00:00Z',
};
const proposal = (id: string, status: string, name: string) => ({
  id, posting_id: 'p1', freelancer_id: `f-${id}`, cover_letter: `Letter from ${name}, long enough to read.`, bid_amount: '700', eta_days: 3, status, created_at: '2026-12-06T11:00:00Z',
  freelancer_name: name, freelancer_username: null, freelancer_rating: 0, contract_id: null,
});

const calls: string[] = [];
const server = setupServer(
  http.get('*/api/v1/proposals/mine', () => HttpResponse.json([
    { ...proposal('a', 'accepted', 'Me'), contract_id: 'c1', posting_title: 'Thesis typesetting', posting_status: 'in_progress', poster_name: 'Client', can_open: true },
    { ...proposal('b', 'rejected', 'Me'), posting_title: 'Lab report', posting_status: 'open', poster_name: 'Other', can_open: false },
  ])),
  http.get('*/api/v1/postings', () => HttpResponse.json({ items: [{ ...posting, proposals: 4, new_proposals: 2 }], total: 1, page: 1, page_size: 20 })),
  http.get('*/api/v1/postings/p1', () => HttpResponse.json({ ...posting, poster_name: 'Me', hired: 0, invited_me: false, my_proposal: null })),
  http.get('*/api/v1/postings/p1/proposals', () => HttpResponse.json([proposal('x', 'submitted', 'Nadia'), proposal('y', 'shortlisted', 'Rafi')])),
  http.all('*/api/v1/proposals/*', ({ request }) => { calls.push(`${request.method} ${new URL(request.url).pathname.split('/proposals/')[1]}`); return HttpResponse.json(proposal('x', 'shortlisted', 'Nadia')); }),
  http.all('*/api/v1/*', () => HttpResponse.json([])),
);
setupDom();
beforeAll(() => { server.listen({ onUnhandledFrame: 'bypass' }); useAuth.setState({ me: { id: 'u1', account_type: 'user', status: 'active' } as Me, token: 't', ready: true }); });
afterEach(() => { server.resetHandlers(); calls.length = 0; });
afterAll(() => server.close());

describe('proposals', () => {
  it('lists what I sent, with a way into the contract and no link to a post I can no longer open', async () => {
    renderApp(<MyProposalsPage />);
    expect((await screen.findByRole('link', { name: 'Thesis typesetting' })).getAttribute('href')).toBe('/jobs/p1');
    expect(screen.getByRole('link', { name: 'Open contract' }).getAttribute('href')).toBe('/app/contracts/c1');
    expect(screen.getByText('Lab report')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Lab report' })).toBeNull();
    expect(screen.getByText('Not selected')).toBeTruthy();
  });

  it('shows on my posts how many are waiting for an answer', async () => {
    renderApp(<MyPosts />);
    expect(await screen.findByText('Proposals: 4')).toBeTruthy();
    expect(screen.getByText('2 new')).toBeTruthy();
  });

  it('lets the poster shortlist and decline, shortlisted first', async () => {
    const user = userEvent.setup();
    renderApp(<Routes><Route path="/" element={<Navigate to="/jobs/p1" replace />} /><Route path="/jobs/:id" element={<JobDetail />} /></Routes>);
    await screen.findByText('Nadia');
    const [first, second] = screen.getAllByRole('article');
    expect(within(first).getByText('Rafi')).toBeTruthy();
    await user.click(within(second).getByRole('button', { name: 'Shortlist' }));
    await user.click(within(first).getByRole('button', { name: 'Remove from shortlist' }));
    await user.click(within(second).getByRole('button', { name: 'Decline' }));
    await user.click(within(second).getByRole('button', { name: 'Confirm: Decline' }));
    await vi.waitFor(() => expect(calls).toEqual(['POST x/shortlist', 'DELETE y/shortlist', 'POST x/decline']));
  });
});
