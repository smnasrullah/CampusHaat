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
  /** A connection lost without being asked to close (for the reconnect telemetry; no user data in it). */
  onDrop?: (d: DropInfo) => void;
  WebSocketImpl?: typeof WebSocket;
  /** tests: a fixed random number makes the jitter exact */
  random?: () => number;
  /** tests: whether the tab is hidden */
  hidden?: () => boolean;
}

export interface DropInfo { code: number; attempt: number; connectedMs: number; hidden: boolean }

export const PING_MS = 25_000;
/** no answer to a ping this long after it (in a visible tab) means the connection is dead even if no close came */
export const PONG_TIMEOUT_MS = 10_000;
export const MAX_BACKOFF_MS = 30_000;
/** server close codes */
const SIGN_IN_AGAIN = 4401, NOT_ALLOWED = 4403, TOO_MANY = 4429;
/** the server restarts (deploy) or the endpoint goes away: it is back in seconds */
const RESTARTING = new Set([1001, 1012]);
/** our own close after a missed pong */
const NO_PONG = 4000;
/** 4401 after this many good refreshes in a row (no "ready" between): something else is wrong, stop asking */
const MAX_AUTH_RETRIES = 2;

export const backoff = (attempt: number): number => Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt);
/** ±30 %, so tabs disconnected together (a deploy) do not all come back in the same second; never above the cap */
export const jitter = (ms: number, random: () => number = Math.random): number => Math.min(MAX_BACKOFF_MS, Math.round(ms * (0.7 + 0.6 * random())));

export function createLiveSocket(o: SocketOptions) {
  const Impl = o.WebSocketImpl ?? WebSocket;
  const random = o.random ?? Math.random;
  const isHidden = o.hidden ?? (() => typeof document !== 'undefined' && document.hidden);
  let ws: WebSocket | null = null;
  let ping: ReturnType<typeof setInterval> | undefined;
  let pongDue: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let waiting = false; // a retry is scheduled
  let attempt = 0;
  let authFailures = 0;
  let readyAt = 0;
  let stopped = false;

  const send = (frame: object): boolean => {
    if (ws?.readyState !== 1) return false;
    ws.send(JSON.stringify(frame));
    return true;
  };

  function schedule(delay: number) {
    if (stopped) return;
    clearTimeout(retry);
    waiting = true;
    retry = setTimeout(() => { waiting = false; void connect(); }, delay);
  }

  function heartbeat() {
    if (!send({ type: 'ping' })) return;
    clearTimeout(pongDue);
    pongDue = setTimeout(() => {
      // a hidden tab's timers run late (browsers throttle them to once a minute): a late answer proves nothing there
      if (isHidden() || !ws) return;
      const sock = ws;
      lost(sock, NO_PONG);
      sock.close(NO_PONG);
    }, PONG_TIMEOUT_MS);
  }

  /** The connection is gone: say so, and decide when to try again. */
  function lost(sock: WebSocket, code: number) {
    if (ws !== sock) return;
    ws = null;
    clearInterval(ping);
    clearTimeout(pongDue);
    o.onStatus?.(false);
    if (stopped) return;
    o.onDrop?.({ code, attempt, connectedMs: readyAt ? Date.now() - readyAt : 0, hidden: isHidden() });
    readyAt = 0;
    if (code === NOT_ALLOWED) return;
    let delay = jitter(backoff(attempt), random);
    if (code === TOO_MANY) delay = MAX_BACKOFF_MS;
    if (RESTARTING.has(code)) delay = 500 + Math.round(1000 * random());
    attempt += 1;
    if (code !== SIGN_IN_AGAIN) return schedule(delay);
    authFailures += 1;
    if (authFailures > MAX_AUTH_RETRIES) return; // the app's own 401 handling signs the user out if the session is gone
    void o.refresh().then((t) => { if (t) schedule(delay); });
  }

  async function connect() {
    if (stopped || ws) return;
    let ticket: string | null = null;
    try { ticket = await o.getTicket(); } catch { ticket = null; }
    if (stopped || ws) return;
    if (!ticket) {
      schedule(jitter(backoff(attempt), random));
      attempt += 1;
      return;
    }
    const sock = new Impl(o.url);
    ws = sock;
    sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', ticket })); // never in the URL: proxies log URLs
    sock.onmessage = (m: MessageEvent) => {
      clearTimeout(pongDue); // any frame proves the connection is alive
      let event: LiveEvent;
      try { event = JSON.parse(String(m.data)) as LiveEvent; } catch { return; }
      if (event.type === 'ready') {
        attempt = 0;
        authFailures = 0;
        readyAt = Date.now();
        clearInterval(ping);
        ping = setInterval(heartbeat, PING_MS);
        o.onStatus?.(true);
      }
      o.onEvent(event);
    };
    sock.onclose = (c: CloseEvent) => lost(sock, c.code);
  }

  void connect();
  return {
    typing: (conversationId: string) => void send({ type: 'typing', conversation_id: conversationId }),
    delivered: (conversationId: string, seq: number) => void send({ type: 'delivered', conversation_id: conversationId, seq }),
    /** Back online, or the tab is shown again: a retry that is waiting runs now. */
    wake() {
      if (stopped || !waiting) return;
      clearTimeout(retry);
      waiting = false;
      void connect();
    },
    close() {
      stopped = true;
      clearInterval(ping);
      clearTimeout(pongDue);
      clearTimeout(retry);
      const sock = ws;
      ws = null;
      sock?.close();
    },
  };
}
