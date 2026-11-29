/** The live connection to the API (backend/app/api/routers/realtime.py): authenticates with the first frame, pings,
 *  reconnects with backoff, and refreshes the access token when the server says the login is no longer accepted.
 *  No React here, so it can be tested with a fake WebSocket. */

export type LiveEvent =
  | { type: 'ready'; online: string[] }
  | { type: 'pong' }
  | { type: 'resync' }
  | { type: 'message'; conversation_id: string; message: ChatMessage }
  | { type: 'typing'; conversation_id: string; user_id: string }
  | { type: 'presence'; user_id: string; online: boolean }
  | { type: 'read'; conversation_id: string }
  | { type: 'notification'; kind: string };

export interface ChatMessage {
  id: string; conversation_id: string; sender_id: string | null; body: string; is_system: boolean;
  system_code: string | null; system_params: Record<string, string>; attachment_count: number; created_at: string;
}

export interface SocketOptions {
  url: string;
  getToken: () => string | null;
  /** Get a new access token; null = the user is signed out. */
  refresh: () => Promise<string | null>;
  onEvent: (e: LiveEvent) => void;
  onStatus?: (connected: boolean) => void;
  WebSocketImpl?: typeof WebSocket;
}

export const PING_MS = 25_000;
export const MAX_BACKOFF_MS = 30_000;
/** server close codes */
const SIGN_IN_AGAIN = 4401, NOT_ALLOWED = 4403, TOO_MANY = 4429;

export const backoff = (attempt: number): number => Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt);

export function createLiveSocket(o: SocketOptions) {
  const Impl = o.WebSocketImpl ?? WebSocket;
  let ws: WebSocket | null = null;
  let ping: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;

  const send = (frame: object) => { if (ws?.readyState === 1) ws.send(JSON.stringify(frame)); };

  function schedule(delay: number) {
    if (stopped) return;
    clearTimeout(retry);
    retry = setTimeout(connect, delay);
  }

  function connect() {
    if (stopped) return;
    const token = o.getToken();
    if (!token) return;
    const sock = new Impl(o.url);
    ws = sock;
    sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', token })); // never in the URL: proxies log URLs
    sock.onmessage = (m: MessageEvent) => {
      let event: LiveEvent;
      try { event = JSON.parse(String(m.data)) as LiveEvent; } catch { return; }
      if (event.type === 'ready') {
        attempt = 0;
        clearInterval(ping);
        ping = setInterval(() => send({ type: 'ping' }), PING_MS);
        o.onStatus?.(true);
      }
      o.onEvent(event);
    };
    sock.onclose = (c: CloseEvent) => {
      if (ws !== sock) return;
      ws = null;
      clearInterval(ping);
      o.onStatus?.(false);
      if (stopped || c.code === NOT_ALLOWED) return;
      const delay = c.code === TOO_MANY ? MAX_BACKOFF_MS : backoff(attempt);
      attempt += 1;
      if (c.code === SIGN_IN_AGAIN) void o.refresh().then((t) => { if (t) schedule(delay); });
      else schedule(delay);
    };
  }

  connect();
  return {
    typing: (conversationId: string) => send({ type: 'typing', conversation_id: conversationId }),
    close() {
      stopped = true;
      clearInterval(ping);
      clearTimeout(retry);
      const sock = ws;
      ws = null;
      sock?.close();
    },
  };
}
