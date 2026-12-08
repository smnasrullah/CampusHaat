// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findTarget, HIGHLIGHT_CLASS, useArrivalHighlight } from './arrivalHighlight';

const ID = '123e4567-e89b-12d3-a456-426614174000';
describe('findTarget', () => {
  it('finds the item a page marked with data-entity-id, else the page heading', () => {
    const root = document.createElement('main');
    root.innerHTML = `<h1>Order</h1><div data-entity-id="${ID}">row</div>`;
    expect(findTarget(root, ID)?.textContent).toBe('row');
    expect(findTarget(root, true)?.textContent).toBe('Order');
    expect(findTarget(root, 'not-an-id"] , body [x="')?.textContent).toBe('Order'); // never a selector from outside
  });
  it('prefers the part of the page the address names', () => {
    const root = document.createElement('main');
    root.innerHTML = `<h1>Order</h1><div data-section="offers">offers</div>`;
    expect(findTarget(root, ID, '#offers')?.textContent).toBe('offers');
    expect(findTarget(root, ID, '#"] , body [x="')?.textContent).toBe('Order');
  });
});

describe('arriving before the page has loaded', () => {
  beforeEach(() => { vi.useFakeTimers(); window.matchMedia = () => ({ matches: true }) as MediaQueryList; Element.prototype.scrollIntoView = () => {}; });
  afterEach(() => vi.useRealTimers());

  it('waits for the row instead of settling for the heading at once', async () => {
    function Page() {
      const main = useRef<HTMLElement>(null);
      useArrivalHighlight(main);
      return createElement('main', { ref: main }, createElement('h1', null, 'My items'));
    }
    const view = render(createElement(MemoryRouter, { initialEntries: [{ pathname: '/x', state: { highlight: ID } }] }, createElement(Page)));
    await act(() => vi.advanceTimersByTimeAsync(300));
    const heading = view.container.querySelector('h1')!;
    expect(heading.classList.contains(HIGHLIGHT_CLASS)).toBe(false);
    const row = document.createElement('div');
    row.dataset.entityId = ID;
    view.container.querySelector('main')!.append(row);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(row.classList.contains(HIGHLIGHT_CLASS)).toBe(true);
    expect(heading.classList.contains(HIGHLIGHT_CLASS)).toBe(false);
    view.unmount();
  });
});
