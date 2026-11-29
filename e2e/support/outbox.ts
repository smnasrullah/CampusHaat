/** The development mailbox (EMAIL_BACKEND / SMS_BACKEND=console): one text file per message. */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { OUTBOX } from './env.ts';

export interface Message { kind: 'email' | 'sms'; to: string; template: string; body: string }

export function messages(to: string): Message[] {
  let names: string[];
  try {
    names = readdirSync(OUTBOX);
  } catch {
    return []; // nothing has been sent yet
  }
  const out: Message[] = [];
  for (const name of names) {
    const text = readFileSync(path.join(OUTBOX, name), 'utf-8').replace(/\r\n/g, '\n');
    const head = /^To: (.*)\nTemplate: (.*)\nSubject: .*\n\n/.exec(text);
    if (head && head[1] === to) out.push({ kind: name.startsWith('sms') ? 'sms' : 'email', to, template: head[2], body: text.slice(head[0].length) });
  }
  return out;
}

/** Mail and SMS are sent after the response, so wait for it. */
async function waitFor(to: string, template: string, pattern: RegExp): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(() => (found = messages(to).filter((m) => m.template === template).map((m) => pattern.exec(m.body)?.[1]).find(Boolean)), { message: `${template} message`, timeout: 20_000 })
    .toBeTruthy();
  return found!;
}

export const emailLinkToken = (email: string) => waitFor(email.toLowerCase(), 'reg_verify', /verify-email\?t=([\w-]+)/);
/** `phone` as typed (01XXXXXXXXX); SMS go to the international form. */
export const smsCode = (phone: string) => waitFor(`+88${phone}`, 'reg_otp', /(?<!\d)(\d{6})(?!\d)/);
/** The 6-digit email OTP sent to `to` (template email_otp; any purpose). Needs VERIFICATION_METHODS to include email_otp. */
export const emailOtp = (to: string) => waitFor(to.toLowerCase(), 'email_otp', /(?<!\d)(\d{6})(?!\d)/);
