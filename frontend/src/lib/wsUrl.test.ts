import { describe, expect, it } from 'vitest';
import { wsUrl } from './wsUrl';

const page = (href: string) => new URL(href);

describe('wsUrl', () => {
  // Phase 24 regression: on Vercel the page host only rewrites HTTP; an upgrade there reaches the API as a plain GET (404)
  it('goes straight to VITE_WS_BASE, never to the page host, when it is set', () => {
    const url = wsUrl('wss://campushaat-api.onrender.com', page('https://campushaat.vercel.app/app/messages'));
    expect(url).toBe('wss://campushaat-api.onrender.com/api/v1/ws');
    expect(url).not.toContain('vercel.app');
  });

  it('accepts the base with a trailing slash or an https:// scheme', () => {
    expect(wsUrl('https://api.example.com/', page('https://example.com/'))).toBe('wss://api.example.com/api/v1/ws');
  });

  it('never opens ws:// from an https page (the browser would block it as mixed content)', () => {
    expect(wsUrl('ws://api.example.com', page('https://example.com/'))).toBe('wss://api.example.com/api/v1/ws');
  });

  it('without a base: the page origin, wss on https and ws on http (Vite and nginx proxy the upgrade)', () => {
    expect(wsUrl('', page('https://campushaat.app/x'))).toBe('wss://campushaat.app/api/v1/ws');
    expect(wsUrl(undefined, page('http://localhost:5173/'))).toBe('ws://localhost:5173/api/v1/ws');
  });
});
