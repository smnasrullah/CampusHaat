/** The live connection to the API (backend/app/api/routers/realtime.py): authenticates with a single-use ticket in the
 *  first frame, pings, reconnects with backoff (a new ticket each time) and refreshes the session on close code 4401.
 *  No React here, so it can be tested with a fake WebSocket. */

export type LiveEvent =
  | { type: 'ready'; online: string[] }
  | { type: 'pong' }
  | { type: 'resync' }
  | { type: 'message'; conversation_id: string; message: ChatMessage }
  | { type: 'message_edited'; conversation_id: string; message: ChatMessage }
  | { type: 'message_deleted'; conversation_id: string; message_id: string; seq: number }
  | { type: 'message.delivered' | 'message.read'; conversation_id: string; seq: number; at: string }
  | { type: 'conversation'; conversation_id: string }
  | { type: 'support'; conversation_id: string }
  | { type: 'typing'; conversation_id: string; user_id: string }
  | { type: 'presence'; user_id: string; online: boolean }
  | { type: 'read'; conversation_id: string; seq?: number }
  | { type: 'notification'; kind: string };

export interface Quote {
  id: string; sender_id: string | null; from_admin: boolean; body: string; attachment_count: number; deleted: boolean;
}

export interface ChatMessage {
  id: string; conversation_id: string; seq: number; sender_id: string | null; from_admin: boolean; body: string; is_system: boolean;
  system_code: string | null; system_params: Record<string, string>; attachment_count: number; reply_to: Quote | null;
  client_msg_id: string | null; created_at: string; edited_at: string | null; deleted: boolean;
  /** Client only: a message that is still on its way (never sent by the server). */
  pending?: 'sending' | 'failed';
}

export interface SocketOptions {
  url: string;
  /** A fresh single-use ticket (POST /ws/ticket) for every connection; null = not possible now. */
  getTicket: () => Promise<string | null>;
  /** Refresh the session (used after close code 4401); null = the user is signed out. */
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
    retry = setTimeout(() => { void connect(); }, delay);
  }

  async function connect() {
    if (stopped) return;
    let ticket: string | null = null;
    try { ticket = await o.getTicket(); } catch { ticket = null; }
    if (stopped) return;
    if (!ticket) {
      schedule(backoff(attempt));
      attempt += 1;
      return;
    }
    const sock = new Impl(o.url);
    ws = sock;
    sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', ticket })); // never in the URL: proxies log URLs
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

  void connect();
  return {
    typing: (conversationId: string) => send({ type: 'typing', conversation_id: conversationId }),
    delivered: (conversationId: string, seq: number) => send({ type: 'delivered', conversation_id: conversationId, seq }),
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
