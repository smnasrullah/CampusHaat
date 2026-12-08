// @vitest-environment jsdom
/** Reviews I wrote and reviews about me; a notification lands on the second. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { MyReviewsPage } from './MyReviews';

const review = (id: string, comment: string) => ({ id, context: 'order', context_id: 'o1', rating: 5, comment, reviewee_role: 'seller', other_name: 'Rafi', about: 'CH-1', created_at: '2026-12-06T10:00:00Z' });
const server = setupServer(http.get('*/api/v1/reviews/mine', ({ request }) => HttpResponse.json([new URL(request.url).searchParams.get('received') ? review('r2', 'About me') : review('r1', 'By me')])));
setupDom();
beforeAll(() => server.listen({ onUnhandledFrame: 'bypass' }));
afterAll(() => server.close());

describe('my reviews', () => {
  it('switches between what I wrote and what was written about me', async () => {
    const user = userEvent.setup();
    renderApp(<MyReviewsPage />);
    expect(await screen.findByText('By me')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'About me' }));
    expect(await screen.findByText('About me', { selector: 'p' })).toBeTruthy();
    expect(screen.queryByText('By me')).toBeNull();
  });
});
