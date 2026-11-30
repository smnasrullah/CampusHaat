/** The development mailbox (EMAIL_BACKEND=console): one text file per message, oldest first. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { OUTBOX } from './env.ts';

export interface Message { to: string; template: string; body: string }

/** Every mail to `to`, oldest first (file names are random: the order is the time the file was written). */
export function messages(to: string): Message[] {
  let names: string[];
  try {
    names = readdirSync(OUTBOX);
  } catch {
    return []; // nothing has been sent yet
  }
  const out: (Message & { at: number })[] = [];
  for (const name of names) {
    const file = path.join(OUTBOX, name);
    const text = readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');
    const head = /^To: (.*)\nTemplate: (.*)\nSubject: .*\n\n/.exec(text);
    if (head && head[1] === to) out.push({ to, template: head[2], body: text.slice(head[0].length), at: statSync(file).mtimeMs });
  }
  return out.sort((a, b) => a.at - b.at).map(({ at: _, ...m }) => m);
}

/** How many mails `to` has had so far: pass it to emailOtp to wait for the NEXT code. */
export const mailCount = (to: string) => messages(to.toLowerCase()).length;

const CODE = /(?<!\d)(\d{6})(?!\d)/;

/**
 * The newest 6-digit email OTP sent to `to` (template email_otp; any purpose), once more than `after` mails have
 * arrived. Mail is sent after the HTTP response, so this waits. Without `after` an older code would do, so a second
 * code for the same address (a resend, another login) must pass the mailCount taken before asking for it.
 * Needs VERIFICATION_METHODS to include email_otp (the email-otp project).
 */
export async function emailOtp(to: string, after = 0): Promise<string> {
  const address = to.toLowerCase();
  let found: string | undefined;
  await expect
    .poll(() => {
      // other mails (a new-device notice, say) may arrive in between: the newest code among the new ones
      const newest = messages(address).slice(after).filter((m) => m.template === 'email_otp').at(-1);
      return (found = newest && CODE.exec(newest.body)?.[1]);
    }, { message: `email_otp message to ${address}`, timeout: 20_000 })
    .toBeTruthy();
  return found!;
}
