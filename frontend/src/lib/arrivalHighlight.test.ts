// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { findTarget } from './arrivalHighlight';

const ID = '123e4567-e89b-12d3-a456-426614174000';
describe('findTarget', () => {
  it('finds the item a page marked with data-entity-id, else the page heading', () => {
    const root = document.createElement('main');
    root.innerHTML = `<h1>Order</h1><div data-entity-id="${ID}">row</div>`;
    expect(findTarget(root, ID)?.textContent).toBe('row');
    expect(findTarget(root, true)?.textContent).toBe('Order');
    expect(findTarget(root, 'not-an-id"] , body [x="')?.textContent).toBe('Order'); // never a selector from outside
  });
});
