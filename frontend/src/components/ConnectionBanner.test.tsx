// @vitest-environment jsdom
/** The connection line: offline at once; a lost socket only after a moment; "back online" briefly, then nothing. */
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACK_SHOWN_MS, connection, RECONNECTING_AFTER_MS } from '@/lib/connection';
import { setupDom } from '@/test/setup';
import { ConnectionBanner } from './ConnectionBanner';

setupDom();
let online = true;
const go = (on: boolean) => act(() => { online = on; dispatchEvent(new Event(on ? 'online' : 'offline')); });
const sock = (s: 'idle' | 'open' | 'down') => act(() => connection.setSocket(s));
const line = () => document.querySelector('[data-connection]')?.getAttribute('data-connection') ?? 'none';
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  connection.setSocket('idle');
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the connection line', () => {
  it('shows nothing while all is well', () => {
    sock('open');
    render(<ConnectionBanner />);
    expect(line()).toBe('none');
  });

  it('offline: says messages will wait; back: "Back online", which goes away by itself', async () => {
    sock('open');
    render(<ConnectionBanner />);
    go(false);
    expect(screen.getByText('You are offline. Messages will send when you are back.')).toBeTruthy();
    go(true);
    expect(line()).toBe('back');
    expect(screen.getByText('Back online')).toBeTruthy();
    await wait(BACK_SHOWN_MS + 10);
    expect(line()).toBe('none');
  });

  it('back from offline with the socket still down: "Reconnecting…" until it is up', async () => {
    sock('open');
    render(<ConnectionBanner />);
    go(false);
    sock('down');
    go(true);
    expect(line()).toBe('reconnecting');
    expect(screen.getByText('Reconnecting…')).toBeTruthy();
    sock('open');
    expect(line()).toBe('back');
  });

  it('a short socket blip says nothing; a longer one says "Reconnecting…"', async () => {
    sock('open');
    render(<ConnectionBanner />);
    sock('down');
    await wait(RECONNECTING_AFTER_MS - 500);
    expect(line()).toBe('none');
    sock('open');
    await wait(RECONNECTING_AFTER_MS);
    expect(line()).toBe('none');
    sock('down');
    await wait(RECONNECTING_AFTER_MS + 10);
    expect(line()).toBe('reconnecting');
  });

  it('signed out (no socket wanted): only the browser\'s online state counts', () => {
    render(<ConnectionBanner />);
    expect(line()).toBe('none');
  });
});
