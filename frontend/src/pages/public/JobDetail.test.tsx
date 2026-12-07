// @vitest-environment jsdom
/** A member applies to a job: the page says so after the proposal is saved (Phase 19-5: the message used to vanish with the re-keyed panel). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupDom } from '@/test/setup';
import { useAuth, type Me } from '@/store/auth';
import { JobDetail } from './JobsPages';

const me: Me = {
  id: 'u2', email: 'a@example.com', phone: '01700000000', full_name: 'Mina', username: null, status: 'active', account_type: 'user', approval_status: null,
  must_change_password: false, kyc_deadline: null, profile: null, rating_as_seller: 0, rating_as_buyer: 0, rating_count: 0,
};
const posting = {
  id: 'p1', poster_id: 'u1', post_type: 'task', visibility: 'public', title: 'Thesis typesetting', description: 'Typeset a forty page thesis in LaTeX.', skills: [],
  budget_type: 'fixed', budget_min: '500', budget_max: '900', deadline: null, status: 'open', team_size: 1, created_at: '2026-12-06T10:00:00Z',
  poster_name: 'Client', hired: 0, invited_me: false, my_proposal: null as null | Record<string, unknown>,
};
const proposal = { id: 'pr1', posting_id: 'p1', freelancer_id: 'u2', cover_letter: 'I have typeset several theses with LaTeX.', bid_amount: '1500', eta_days: 3, status: 'submitted', created_at: '2026-12-06T11:00:00Z', freelancer_name: 'Mina', freelancer_username: null, freelancer_rating: 0, contract_id: null };

let saved = false;
const server = setupServer(
  http.get('*/api/v1/postings/p1', () => HttpResponse.json({ ...posting, my_proposal: saved ? proposal : null })),
  http.post('*/api/v1/postings/p1/proposals', () => { saved = true; return HttpResponse.json(proposal, { status: 201 }); }),
  http.all('*/api/v1/*', () => HttpResponse.json([])),
);

setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
beforeEach(() => { saved = false; useAuth.setState({ me, token: 't', ready: true }); });
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('applying to a job', () => {
  it('shows "Your proposal was sent." together with the saved proposal', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/jobs/p1']}><Routes><Route path="/jobs/:id" element={<JobDetail />} /></Routes></MemoryRouter>
      </QueryClientProvider>,
    );
    await user.type(await screen.findByRole('textbox', { name: /Cover/ }), 'I have typeset several theses with LaTeX.');
    await user.type(screen.getByRole('spinbutton', { name: /Your bid|Bid/ }), '1500');
    await user.click(screen.getByRole('button', { name: 'Send proposal' }));
    expect(await screen.findByText('My proposal')).toBeTruthy(); // the saved proposal replaced the form
    expect(await screen.findByText('Your proposal was sent.')).toBeTruthy();
  });
});
