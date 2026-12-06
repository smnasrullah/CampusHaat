// k6: SOCKETS concurrent WebSockets (one signed-in user each, chatting in pairs) through the load balancer.
// Every user sends a message over HTTP every SEND_EVERY_MS; the partner's socket measures the time from the start
// of that request until the message arrives (one process, one clock).   make load-test
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';
import { clearInterval, setInterval, setTimeout } from 'k6/timers';
import { WebSocket } from 'k6/websockets';

const users = JSON.parse(open('/shared/users.json'));
const SOCKETS = Number(__ENV.SOCKETS || 100);
const SECONDS = Number(__ENV.DURATION_SECONDS || 120);
const EVERY = Number(__ENV.SEND_EVERY_MS || 4000); // 15 a minute: under the 30 a minute per-user limit
const BASE = 'http://lb/api/v1';

const delivery = new Trend('chat_delivery_ms', true);
const connectTime = new Trend('chat_ready_ms', true);
const sent = new Counter('chat_sent');
const received = new Counter('chat_received');
const ready = new Rate('chat_socket_ready');
const dropped = new Rate('chat_socket_dropped');

export const options = {
  scenarios: { chat: { executor: 'per-vu-iterations', vus: SOCKETS, iterations: 1, maxDuration: `${SECONDS + 60}s` } },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    chat_socket_ready: ['rate==1'],
    chat_socket_dropped: ['rate==0'],
    chat_delivery_ms: ['p(95)<1000'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const me = users[exec.vu.idInTest - 1];
  const started = Date.now();
  // a single-use ticket for the socket's first frame (the access token never travels over the socket)
  const ticket = http.post(`${BASE}/ws/ticket`, null, { headers: { Authorization: `Bearer ${me.token}` }, tags: { name: 'ws ticket' } }).json('ticket');
  const ws = new WebSocket('ws://lb/api/v1/ws');
  let sender, pinger;
  let closing = false;
  let isReady = false;

  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', ticket }));
  ws.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.type === 'ready') {
      isReady = true;
      ready.add(true);
      connectTime.add(Date.now() - started);
      pinger = setInterval(() => ws.send(JSON.stringify({ type: 'ping' })), 25000);
      // spread the senders evenly instead of all firing together
      setTimeout(() => {
        const send = () => {
          ws.send(JSON.stringify({ type: 'typing', conversation_id: me.conversation }));
          sent.add(1);
          http
            .asyncRequest('POST', `${BASE}/conversations/${me.conversation}/messages`, JSON.stringify({ body: `t=${Date.now()}` }), {
              headers: { Authorization: `Bearer ${me.token}`, 'Content-Type': 'application/json' },
              tags: { name: 'send message' },
            })
            .then((r) => check(r, { 'message accepted': (x) => x.status === 201 }));
        };
        send();
        sender = setInterval(send, EVERY);
      }, Math.random() * EVERY);
      setTimeout(() => {
        clearInterval(sender); // stop sending, wait for what is on the way, then leave
        setTimeout(() => {
          closing = true;
          clearInterval(pinger);
          ws.close();
        }, 5000);
      }, SECONDS * 1000);
    } else if (e.type === 'message' && e.message.sender_id !== me.id && !e.message.is_system) {
      received.add(1);
      delivery.add(Date.now() - Number(e.message.body.slice(2)));
    }
  };
  ws.onclose = () => {
    if (!isReady) ready.add(false);
    dropped.add(!closing);
    clearInterval(sender);
    clearInterval(pinger);
  };
}
