// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { ErrorBoundary } from './ErrorBoundary';

setupDom();
function Broken(): never { throw new TypeError('reading private detail 01700000000'); }
afterEach(() => vi.restoreAllMocks());

describe('a page that crashes', () => {
  it('says so, gives a reference without the error text, and a way on', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderApp(<ErrorBoundary><Broken /></ErrorBoundary>);
    expect(screen.getByRole('heading', { name: 'Something went wrong on this page' })).toBeTruthy();
    expect(screen.getByTestId('error-ref').textContent).toMatch(/TypeError/);
    expect(document.body.textContent).not.toContain('01700000000');
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeTruthy();
  });
});

describe('a page that cannot load without a connection', () => {
  it('says the device is offline', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderApp(<ErrorBoundary><Broken /></ErrorBoundary>);
    expect(screen.getByRole('heading', { name: 'You are offline' })).toBeTruthy();
  });
});
