// @vitest-environment jsdom
/** Saved views: named presets kept in this browser only. */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import { SavedViews } from './SavedViews';

setupDom();
beforeEach(() => localStorage.clear());

describe('SavedViews', () => {
  it('saves the current filter by name, applies it later, and removes it', async () => {
    const user = userEvent.setup();
    const apply = vi.fn();
    renderApp(<SavedViews storageKey="users" current={{ q: 'rahim', sort: null }} onApply={apply} />);
    await user.click(screen.getByRole('button', { name: 'Views' }));
    expect(screen.getByText(/No saved views yet/)).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Name this view' }), 'Rahim only');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(JSON.parse(localStorage.getItem('ch-views:users')!)).toEqual([{ name: 'Rahim only', value: { q: 'rahim', sort: null } }]);

    await user.click(screen.getByRole('button', { name: 'Rahim only' }));
    expect(apply).toHaveBeenCalledWith({ q: 'rahim', sort: null });

    await user.click(screen.getByRole('button', { name: 'Views' }));
    await user.click(screen.getByRole('button', { name: 'Remove the view Rahim only' }));
    expect(JSON.parse(localStorage.getItem('ch-views:users')!)).toEqual([]);
  });

  it('keeps at most ten, newest first, and one per name', async () => {
    const user = userEvent.setup();
    renderApp(<SavedViews storageKey="k" current={{ q: '' }} onApply={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Views' }));
    const box = screen.getByRole('textbox', { name: 'Name this view' });
    for (let i = 0; i < 12; i++) { await user.clear(box); await user.type(box, `v${i}`); await user.click(screen.getByRole('button', { name: 'Save' })); }
    const saved = JSON.parse(localStorage.getItem('ch-views:k')!) as { name: string }[];
    expect(saved).toHaveLength(10);
    expect(saved[0].name).toBe('v11');
    await user.type(box, 'v11');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(JSON.parse(localStorage.getItem('ch-views:k')!)).toHaveLength(10);
  });
});
