// @vitest-environment jsdom
/** Tabs, accordion, tooltip, popover and sheets: keyboard, names, focus return and one shared scroll lock. */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { Modal } from './index';
import { Accordion } from './Accordion';
import { Popover } from './Popover';
import { Sheet } from './Sheet';
import { Tabs } from './Tabs';
import { Tooltip } from './Tooltip';

setupDom();
beforeAll(() => {
  // jsdom has no <dialog> behaviour
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});

const TABS = [
  { id: 'a', label: 'Details', panel: <p>details panel</p> },
  { id: 'b', label: 'Seller reviews', panel: <p>reviews panel</p> },
  { id: 'c', label: 'Ask the seller', panel: <p>ask panel</p> },
];

describe('Tabs', () => {
  it('moves selection with the arrow keys and End', async () => {
    const user = userEvent.setup();
    renderApp(<Tabs label="Listing" tabs={TABS} />);
    const [first] = screen.getAllByRole('tab');
    await user.click(first);
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Seller reviews' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Seller reviews' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('reviews panel');
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Ask the seller' }).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowRight}'); // wraps
    expect(screen.getByRole('tab', { name: 'Details' }).getAttribute('aria-selected')).toBe('true');
  });

  it('gives only the selected tab a tab stop', () => {
    renderApp(<Tabs label="Listing" tabs={TABS} />);
    expect(screen.getAllByRole('tab').map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });
});

describe('Accordion', () => {
  it('opens and closes a section', async () => {
    const user = userEvent.setup();
    renderApp(<Accordion items={[{ id: 'x', title: 'Delivery', content: 'courier text' }]} />);
    const head = screen.getByRole('button', { name: 'Delivery' });
    expect(head.getAttribute('aria-expanded')).toBe('false');
    await user.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('region', { name: 'Delivery' }).textContent).toBe('courier text');
  });
});

describe('Tooltip', () => {
  it('appears on focus and goes away on Escape', async () => {
    const user = userEvent.setup();
    renderApp(<Tooltip content="Verified by NID"><button type="button">badge</button></Tooltip>);
    await user.tab();
    expect(await screen.findByRole('tooltip')).toBeTruthy();
    expect(screen.getByRole('button').getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  });
});

describe('Popover', () => {
  it('returns focus to its trigger on Escape', async () => {
    const user = userEvent.setup();
    renderApp(<Popover label="Account" trigger={<button type="button">me</button>}><a href="/orders">Orders</a></Popover>);
    const trigger = screen.getByRole('button', { name: 'me' });
    await user.click(trigger);
    expect(await screen.findByRole('link', { name: 'Orders' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Orders' })).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Popover inside a popover', () => {
  it('a click in the inner one keeps the outer open; Esc closes the inner first', async () => {
    const user = userEvent.setup();
    renderApp(
      <Popover label="Outer" trigger={<button type="button">outer</button>}>
        <Popover label="Inner" trigger={<button type="button">inner</button>}><button type="button">inside</button></Popover>
      </Popover>,
    );
    await user.click(screen.getByRole('button', { name: 'outer' }));
    await user.click(await screen.findByRole('button', { name: 'inner' }));
    await user.click(await screen.findByRole('button', { name: 'inside' }));
    expect(screen.getByRole('dialog', { name: 'Outer' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Outer' })).toBeTruthy();
  });
});

describe('Sheet', () => {
  function Nested() {
    const [sheet, setSheet] = useState(true);
    const [modal, setModal] = useState(false);
    return (
      <Sheet open={sheet} onClose={() => setSheet(false)} side="right" title="Cart">
        <button type="button" onClick={() => setModal(true)}>open modal</button>
        <button type="button" onClick={() => setSheet(false)}>close sheet</button>
        <Modal open={modal} onClose={() => setModal(false)} title="Remove?"><button type="button" onClick={() => setModal(false)}>no</button></Modal>
      </Sheet>
    );
  }

  it('keeps the page locked until the last overlay closes', async () => {
    const user = userEvent.setup();
    renderApp(<Nested />);
    const locked = () => document.documentElement.classList.contains('modal-open');
    expect(locked()).toBe(true);
    await user.click(screen.getByRole('button', { name: 'open modal' }));
    await user.click(screen.getByRole('button', { name: 'no' }));
    expect(locked()).toBe(true); // the sheet is still open
    await user.click(screen.getByRole('button', { name: 'close sheet' }));
    await waitFor(() => expect(locked()).toBe(false));
  });

  it('Esc in a dialog opened from the sheet closes that dialog only', async () => {
    const user = userEvent.setup();
    renderApp(<Nested />);
    await user.click(screen.getByRole('button', { name: 'open modal' }));
    const modal = screen.getByRole('dialog', { name: 'Remove?' });
    act(() => { modal.dispatchEvent(new Event('cancel', { cancelable: true })); }); // what Esc fires on the top dialog
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove?' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Cart' })).toBeTruthy();
  });

  it('when the browser closes the sheet itself (back gesture, second Esc), it unmounts and unlocks the page', async () => {
    function Harness() {
      const [open, setOpen] = useState(true);
      return <><Sheet open={open} onClose={() => setOpen(false)} side="right" title="Cart"><p>x</p></Sheet><button type="button" onClick={() => setOpen(true)}>reopen</button></>;
    }
    renderApp(<Harness />);
    const dialog = screen.getByRole('dialog', { name: 'Cart' }) as HTMLDialogElement;
    act(() => { dialog.removeAttribute('open'); dialog.dispatchEvent(new Event('close')); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Cart' })).toBeNull());
    expect(document.documentElement.classList.contains('modal-open')).toBe(false);
    await userEvent.setup().click(screen.getByRole('button', { name: 'reopen' }));
    expect(screen.getByRole('dialog', { name: 'Cart' }).hasAttribute('open')).toBe(true);
  });

  it('keeps Tab inside the sheet', async () => {
    const user = userEvent.setup();
    renderApp(<Sheet open onClose={() => {}} side="bottom" title="Filters"><button type="button">one</button><button type="button">two</button></Sheet>);
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    act(() => screen.getByRole('button', { name: 'two' }).focus());
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});
