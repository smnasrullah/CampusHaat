/**
 * What someone was about to do when we asked them to sign in, so it can be done when they come back.
 *
 * Kept in this tab only, written only by a click on our own button. It is deliberately NOT in the address: a link
 * somebody else made must never be able to put things in a cart or open a conversation.
 */
export type Action = 'buy' | 'cart' | 'save' | 'chat';

const KEY = 'ch-intent';
const FRESH_MS = 60 * 60 * 1000;

export function rememberIntent(path: string, action: Action, now = Date.now()): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ path, action, at: now }));
  } catch {
    /* private mode: they come back to the page and tap again */
  }
}

/** The action waiting for this page, once. */
export function takeIntent(path: string, now = Date.now()): Action | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { path: string; action: Action; at: number } | null;
    if (!saved || saved.path !== path) return null;
    sessionStorage.removeItem(KEY);
    return now - saved.at <= FRESH_MS ? saved.action : null;
  } catch {
    return null;
  }
}
