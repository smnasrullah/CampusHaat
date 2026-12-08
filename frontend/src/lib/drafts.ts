/** Long forms are kept on this device while they are typed, one draft per account and form. Never put another person's
 *  details (invitations, addresses) or files in a draft. */
import { useAuth } from '@/store/auth';

const PREFIX = 'ch-draft:';
const key = (form: string) => `${PREFIX}${useAuth.getState().me?.id}:${form}`;

export function readDraft<T>(form: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key(form)) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

/** `null` = nothing worth keeping. */
export function saveDraft(form: string, value: object | null): void {
  if (!useAuth.getState().me) return;
  try {
    if (value) localStorage.setItem(key(form), JSON.stringify(value));
    else localStorage.removeItem(key(form));
  } catch {
    /* private mode or full: the form still works */
  }
}

/** On sign-out: nothing typed stays behind on a shared computer. */
export function dropAllDrafts(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}
