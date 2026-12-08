// @vitest-environment jsdom
/** The help and policy pages say what the software does. */
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { CommunityPage, PrivacyPage, RefundsPage, TermsPage } from './LegalPages';
import { HelpPage } from './HelpPage';

setupDom();

describe('policy pages', () => {
  it('say they are not yet reviewed by a lawyer', () => {
    for (const Page of [TermsPage, PrivacyPage, CommunityPage, RefundsPage]) {
      const view = renderApp(<Page />);
      expect(screen.getByText(/not yet been reviewed by a lawyer/)).toBeTruthy();
      expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThan(2);
      view.unmount();
    }
  });

  it('do not claim that a student needs an NID', () => {
    renderApp(<TermsPage />);
    expect(screen.getByText(/Students and teachers do not need an NID/)).toBeTruthy();
  });

  it('answer common questions and say where to turn', () => {
    renderApp(<HelpPage />);
    expect(screen.getAllByRole('group').length).toBeGreaterThan(5); // one <details> per question
    expect(screen.getByRole('link', { name: 'Refunds and delivery' }).getAttribute('href')).toBe('/refunds');
  });
});
