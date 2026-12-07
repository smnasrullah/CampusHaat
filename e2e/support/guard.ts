/**
 * The sweep's detector: every page of every actor reports what a person with the dev tools open would see.
 *
 *   console errors, uncaught exceptions, failed requests and 4xx / 5xx answers to the BROWSER's own requests
 *   (what a spec asks of the API through `actor.api` is not watched: specs provoke those on purpose).
 *
 * `actors` fails the test when anything is left after the allow-list. A spec that provokes a failure on purpose says so:
 *   actors.allow(/\/api\/v1\/orders/, 'the server is made to answer 500')
 * `E2E_GUARD=report` only writes `test-results/guard-report.jsonl` (to see everything in one run); `off` disables it.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { E2E_DIR } from './env.ts';

export interface Issue { kind: 'console' | 'pageerror' | 'requestfailed' | 'http'; text: string; url: string; page: string }

export const MODE = (process.env.E2E_GUARD ?? 'fail') as 'fail' | 'report' | 'off';

export class Guard {
  readonly issues: Issue[] = [];
  private readonly allowed: { re: RegExp; why: string }[] = [
    // a visitor's first load asks for a session and is told there is none
    { re: /^http 401 \S*\/auth\/refresh/, why: 'a visitor has no refresh cookie' },
  ];

  allow(re: RegExp, why: string): void {
    if (!why) throw new Error('allow(): say why this is expected');
    this.allowed.push({ re, why });
  }

  watch(context: BrowserContext): void {
    context.on('page', (page) => this.attach(page));
  }

  private attach(page: Page): void {
    const add = (kind: Issue['kind'], text: string, url = '') => this.issues.push({ kind, text, url, page: safeUrl(page) });
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      // the browser's own "Failed to load resource" line has no address; the `response` listener below names it
      if (/^Failed to load resource/.test(m.text())) return;
      add('console', m.text(), m.location().url);
    });
    page.on('pageerror', (e) => add('pageerror', String(e)));
    page.on('requestfailed', (r) => {
      const why = r.failure()?.errorText ?? 'failed';
      if (/ERR_ABORTED|cancelled/i.test(why)) return; // a navigation or an unmounted query
      add('requestfailed', `${r.method()} ${r.url()} ${why}`, r.url());
    });
    page.on('response', async (r) => {
      if (r.status() < 400) return;
      // the API's own code (detail.code) says why: "session_revoked", "token_expired" ...
      const code = await r.json().then((b: { detail?: { code?: string } }) => b?.detail?.code, () => undefined);
      add('http', `${r.status()} ${r.request().method()} ${r.url()}${code ? ` [${code}]` : ''}`, r.url());
    });
  }

  /** What is left after the allow-list. Matched against "<kind> <text>", e.g. "http 401 GET http://…/auth/refresh". */
  left(): Issue[] {
    return this.issues.filter((i) => {
      const line = `${i.kind} ${i.text}`.replace(/^http (\d+) (\w+) /, 'http $1 ');
      const bare = line.replace(/ \[\w+\]$/, ''); // without the API's code, so a rule may name either
      return !this.allowed.some((a) => a.re.test(line) || a.re.test(bare));
    });
  }
}

function safeUrl(page: Page): string {
  try { return new URL(page.url()).pathname; } catch { return page.url(); }
}

export function report(title: string, project: string, issues: Issue[]): void {
  if (!issues.length) return;
  const dir = path.join(E2E_DIR, 'test-results');
  fs.mkdirSync(dir, { recursive: true });
  const rows = issues.map((i) => JSON.stringify({ test: title, project, ...i })).join('\n') + '\n';
  fs.appendFileSync(path.join(dir, 'guard-report.jsonl'), rows);
}
