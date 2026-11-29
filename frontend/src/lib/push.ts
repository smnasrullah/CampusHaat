/** Browser push on this device. The handlers are in public/push-sw.js; the server only accepts real push services. */
import { api } from './api';

const FLAG = 'ch-push'; // which account turned push on in this browser

export const pushSupported = (): boolean => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export interface PushConfig { enabled: boolean; public_key: string | null }

const read = (): string | null => { try { return localStorage.getItem(FLAG); } catch { return null; } };
const write = (v: string | null) => { try { if (v) localStorage.setItem(FLAG, v); else localStorage.removeItem(FLAG); } catch { /* private mode */ } };

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export async function pushIsOn(userId: string): Promise<boolean> {
  return pushSupported() && read() === userId && Notification.permission === 'granted' && !!(await currentSubscription());
}

const upload = (sub: PushSubscription) => api.post('/notifications/push/subscriptions', sub.toJSON());

/** Must run from a click: browsers only ask for permission then. Returns false if the user said no. */
export async function enablePush(userId: string, publicKey: string): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') return false;
  // in production the app's own worker (it imports push-sw.js); the dev server has only the push handlers
  await navigator.serviceWorker.register(import.meta.env.PROD ? '/sw.js' : '/push-sw.js');
  const reg = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) };
  let sub: PushSubscription;
  try {
    sub = await reg.pushManager.subscribe(options);
  } catch (e) {
    // an old subscription made with another server key: replace it
    const old = await reg.pushManager.getSubscription();
    if (!old) throw e;
    await old.unsubscribe();
    sub = await reg.pushManager.subscribe(options);
  }
  await upload(sub);
  write(userId);
  return true;
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  write(null);
  if (!sub) return;
  await api.post('/notifications/push/unsubscribe', { endpoint: sub.endpoint });
  await sub.unsubscribe();
}

/** After signing in again: re-attach this device to the new login, only for the account that switched it on. */
export async function resyncPush(userId: string): Promise<void> {
  if (!(await pushIsOn(userId))) return;
  const sub = await currentSubscription();
  if (sub) await upload(sub);
}
