// @vitest-environment jsdom
/** Press ? for the keyboard shortcuts; g then a letter opens a page. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import Shortcuts from './Shortcuts';

setupDom();

describe('shortcuts for a student', () => {
  it('lists them on ? and follows g then o', async () => {
    const user = userEvent.setup();
    renderApp(<><Shortcuts type="user" /><input aria-label="box" /><Routes><Route path="/" element={<p>start</p>} /><Route path="/app/orders" element={<p>orders page</p>} /></Routes></>);
    await user.type(screen.getByRole('textbox', { name: 'box' }), '?'); // typing is never a shortcut
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(document.body);
    await user.keyboard('?');
    expect(screen.getByRole('dialog', { name: 'Shortcuts' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /close/i }));
    await user.keyboard('go');
    expect(screen.getByText('orders page')).toBeTruthy();
  });
});
