// @vitest-environment jsdom
/** The admin is signed out after 15 minutes without input, with a warning a minute before. */
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, setupDom } from '@/test/setup';
import IdleGuard from './IdleGuard';
import { touch } from './idle';

const logout = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/layouts/shell/account', () => ({ doLogout: logout }));

const T0 = 1_800_000_000_000;
const advance = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); };

setupDom();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(T0);
  localStorage.clear();
  logout.mockClear();
});
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

describe('IdleGuard', () => {
  it('warns at 14 minutes and signs out once at 15', async () => {
    touch(T0);
    renderApp(<IdleGuard />);
    await advance(14 * 60_000);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stay signed in' })).toBeTruthy();
    expect(logout).not.toHaveBeenCalled();
    await advance(60_000);
    await advance(30_000);
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('signs out at once when it opens on a stale time', async () => {
    touch(T0 - 16 * 60_000);
    renderApp(<IdleGuard />);
    await advance(0);
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('a key press or a tap keeps the admin signed in; time alone does not', async () => {
    touch(T0);
    renderApp(<IdleGuard />);
    await advance(10 * 60_000);
    fireEvent.keyDown(window, { key: 'a' });
    await advance(10 * 60_000);
    fireEvent.pointerDown(window);
    await advance(10 * 60_000);
    expect(logout).not.toHaveBeenCalled();
    await advance(6 * 60_000);
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('"Stay signed in" closes the warning and starts again', async () => {
    touch(T0);
    renderApp(<IdleGuard />);
    await advance(14 * 60_000 + 10_000);
    fireEvent.click(screen.getByRole('button', { name: 'Stay signed in' }));
    await advance(5_000);
    expect(screen.queryByRole('dialog')).toBeNull();
    await advance(13 * 60_000);
    expect(logout).not.toHaveBeenCalled();
  });

  it('checks again when the tab becomes visible (a laptop waking up)', async () => {
    touch(T0);
    renderApp(<IdleGuard />);
    vi.setSystemTime(T0 + 2 * 60 * 60_000); // slept: no interval ran
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(logout).toHaveBeenCalledTimes(1);
  });
});
