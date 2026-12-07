/** Shared by component tests (files that start with `// @vitest-environment jsdom`). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll } from 'vitest';
import { setLanguage } from '@/i18n';

// findBy / waitFor give up after 1 s by default; ~500 tests in parallel on a busy machine need longer (they failed at random in the full run)
configure({ asyncUtilTimeout: 5000 });

export function setupDom() {
  beforeAll(async () => {
    // what jsdom lacks and the components use
    window.matchMedia ??= (query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false });
    window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    Element.prototype.scrollIntoView ??= function () {};
    // jsdom has no <dialog> behaviour (Modal, Sheet)
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
    await setLanguage('en');
  });
  afterEach(cleanup);
}

/** `client`: pass your own to inspect its caches (e.g. that no secret is left in the mutation cache). */
export function renderApp(ui: ReactElement, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}
