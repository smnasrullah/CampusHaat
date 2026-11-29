/**
 * Authenticator codes, as the user's phone would make them.
 *
 * The API accepts the previous, current and next 30 s step and never the same step twice (replay protection), so
 * this hands out each step once per secret and waits only when all three are used up.
 */
import { generate } from 'otplib';

const STEP = 30;
const used = new Map<string, number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function totp(secret: string): Promise<string> {
  for (;;) {
    const now = Date.now() / 1000;
    const current = Math.floor(now / STEP);
    // the previous step is only safe while the current one has some seconds left
    const oldest = STEP - (now % STEP) > 5 ? current - 1 : current;
    const step = Math.max(oldest, (used.get(secret) ?? 0) + 1);
    if (step <= current + 1) {
      used.set(secret, step);
      return generate({ secret, epoch: step * STEP });
    }
    await sleep(((step - 1) * STEP - now) * 1000 + 500);
  }
}
