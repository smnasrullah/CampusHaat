/** Desktop alerts for chat messages while the tab is in the background. Opt-in only, asked for from a button in the chat
 *  settings (never on page load). The alert names the sender and never shows the message text. */
const KEY = 'ch-desktop-notify';

export const desktopSupported = (): boolean => typeof Notification !== 'undefined';
export const desktopPermission = (): NotificationPermission | 'unsupported' => (desktopSupported() ? Notification.permission : 'unsupported');

const stored = (): boolean => { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } };
/** The user opted in and the browser allows it. */
export const desktopOn = (): boolean => desktopSupported() && Notification.permission === 'granted' && stored();

export async function enableDesktop(): Promise<NotificationPermission | 'unsupported'> {
  if (!desktopSupported()) return 'unsupported';
  const result = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  try { if (result === 'granted') localStorage.setItem(KEY, 'on'); } catch { /* private mode: this visit only */ }
  return result;
}

export function disableDesktop(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** `title` is the sender's name; `text` is a fixed phrase, never the message. */
export function showDesktop(title: string, text: string, conversationId: string, onClick: () => void): void {
  if (!desktopOn() || document.visibilityState === 'visible') return;
  try {
    const n = new Notification(title, { body: text, tag: `chat-${conversationId}` });
    n.onclick = () => { window.focus(); onClick(); n.close(); };
  } catch { /* some browsers only allow it from a service worker */ }
}
