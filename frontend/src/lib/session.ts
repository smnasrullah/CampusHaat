import { api, refreshSession } from './api';
import { serverStatus } from './serverStatus';
import { useAuth, type Me } from '@/store/auth';

export async function loadMe(): Promise<Me | null> {
  try {
    const { data } = await api.get<Me>('/me');
    useAuth.getState().setMe(data);
    return data;
  } catch {
    useAuth.getState().setMe(null);
    return null;
  }
}

/** Called once on app start: use the httpOnly refresh cookie to restore the session silently. */
export async function bootstrapSession(): Promise<void> {
  try {
    const t = await refreshSession();
    if (t) await loadMe();
  } finally {
    // while the server is gone we do not know who this is: keep waiting, so no page jumps to the login screen
    await serverStatus.settled();
    if (!serverStatus.isDown()) useAuth.getState().setReady();
  }
}

export async function completeLogin(token: string): Promise<Me | null> {
  useAuth.getState().setToken(token);
  return loadMe();
}
