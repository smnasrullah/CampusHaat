/**
 * `actors` makes people: each is a separate browser context (own cookies) with an API client on it.
 * `admin` is this worker's admin, for approvals that are not what a spec is about.
 */
import { test as base, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import { bootstrapAdmin } from './admin.ts';
import { Api, json, type Account } from './api.ts';
import { tag } from './data.ts';
import type { Lang } from './i18n.ts';

export interface Guest { context: BrowserContext; page: Page; api: Api }
export type Actor = Account & Guest;

export interface AdminSession {
  account: Account;
  /** An API client with a fresh enough access token. */
  api(): Promise<Api>;
  approveKyc(userId: string): Promise<void>;
  /** A delivery / shop account's approval (after its NID). */
  approveApplication(accountId: string): Promise<void>;
}

type Options = BrowserContextOptions & { lang?: Lang | null; fullName?: string };

export class Actors {
  private readonly open: BrowserContext[] = [];
  private readonly browser: Browser;
  private readonly defaults: BrowserContextOptions;
  private readonly admin: AdminSession;
  constructor(browser: Browser, defaults: BrowserContextOptions, admin: AdminSession) {
    this.browser = browser;
    this.defaults = defaults;
    this.admin = admin;
  }

  /** A visitor. `lang: null` leaves the app's own default (Bangla). */
  async guest({ lang = 'en', fullName: _, ...options }: Options = {}): Promise<Guest> {
    const context = await this.browser.newContext({ ...this.defaults, reducedMotion: 'reduce', ...options });
    this.open.push(context);
    // only when nothing is saved yet: a spec may change the language and expect it to stay changed
    if (lang) await context.addInitScript((l) => { if (!localStorage.getItem('ch-lang')) localStorage.setItem('ch-lang', l); }, lang);
    const page = await context.newPage();
    return { context, page, api: new Api(context.request) };
  }

  /** A student / teacher account: ACTIVE as soon as it is verified (no NID). May buy, sell and post. */
  async user(name = 'Student', options?: Options): Promise<Actor> {
    const g = await this.guest(options);
    // a unique first word: screens often show only the first name
    return { ...g, ...(await g.api.register(options?.fullName ?? `${name}${tag()} E2E`)) };
  }

  /** The same as user(): student / teacher accounts need no NID since Phase 19. Kept for the specs' wording. */
  async verified(name = 'Student', options?: Options): Promise<Actor> {
    return this.user(name, options);
  }

  /** A delivery or shop account, signed up only: NID not submitted, not approved. */
  async applicant(type: 'delivery' | 'shop', name = type === 'delivery' ? 'Courier' : 'Shopkeeper', districts = ['Dhaka'], options?: Options): Promise<Actor> {
    const g = await this.guest(options);
    return { ...g, ...(await g.api.register(options?.fullName ?? `${name}${tag()} E2E`, undefined, undefined, type, districts)) };
  }

  /** A delivery account with its NID and the account approved (rules not acknowledged yet). */
  async courier(name = 'Courier', districts = ['Dhaka'], options?: Options): Promise<Actor> {
    const u = await this.applicant('delivery', name, districts, options);
    await json(u.api.submitKyc(u.fullName));
    await this.admin.approveKyc(u.id);
    await this.admin.approveApplication(u.id);
    return u;
  }

  async shopkeeper(name = 'Shopkeeper', options?: Options): Promise<Actor> {
    const u = await this.applicant('shop', name, ['Dhaka'], options);
    await json(u.api.submitKyc(u.fullName));
    await this.admin.approveKyc(u.id);
    await this.admin.approveApplication(u.id);
    return u;
  }

  /** A new browser signed in as the admin, for the admin screens. */
  async adminPage(options?: Options): Promise<Guest> {
    const g = await this.guest(options);
    await g.api.login(this.admin.account);
    return g;
  }

  async close(): Promise<void> {
    await Promise.all(this.open.map((c) => c.close()));
  }
}

export const test = base.extend<{ actors: Actors }, { admin: AdminSession }>({
  admin: [
    async ({ playwright }, use, workerInfo) => {
      const request = await playwright.request.newContext({ baseURL: workerInfo.project.use.baseURL });
      const api = new Api(request);
      const account = await bootstrapAdmin(api);
      let at = Date.now();
      const fresh = async () => {
        if (Date.now() - at > 10 * 60_000) { // access tokens live 15 minutes
          await api.login(account);
          at = Date.now();
        }
        return api;
      };
      await use({
        account,
        api: fresh,
        async approveKyc(userId) {
          const a = await fresh();
          const rows = await json<{ id: string; user_id: string }[]>(a.get('/admin/kyc'));
          await json(a.post(`/admin/kyc/${rows.find((r) => r.user_id === userId)!.id}/approve`));
        },
        async approveApplication(accountId) {
          await json((await fresh()).post(`/admin/applications/${accountId}/approve`));
        },
      });
      await request.dispose();
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  actors: async ({ browser, contextOptions, baseURL, serviceWorkers, timezoneId, viewport, userAgent, admin }, use) => {
    const actors = new Actors(browser, { ...contextOptions, baseURL, serviceWorkers, timezoneId, viewport, userAgent }, admin);
    await use(actors);
    await actors.close();
  },
});
export { expect };
