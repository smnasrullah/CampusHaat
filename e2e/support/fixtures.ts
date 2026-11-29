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
  approveRole(userId: string, role: 'delivery' | 'shop'): Promise<void>;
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

  /** Signed up, NID not yet submitted. */
  async user(name = 'Student', options?: Options): Promise<Actor> {
    const g = await this.guest(options);
    // a unique first word: screens often show only the first name
    return { ...g, ...(await g.api.register(options?.fullName ?? `${name}${tag()} E2E`)) };
  }

  /** Signed up and NID approved: may buy, sell and post. */
  async verified(name = 'Student', options?: Options): Promise<Actor> {
    const u = await this.user(name, options);
    await json(u.api.submitKyc(u.fullName));
    await this.admin.approveKyc(u.id);
    return u;
  }

  async courier(name = 'Courier', districts = ['Dhaka'], options?: Options): Promise<Actor> {
    const u = await this.verified(name, options);
    const ids = await Promise.all(districts.map((d) => u.api.districtId(d)));
    await json(u.api.post('/delivery/apply', { vehicle: 'motorbike', base_area_id: ids[0], address: `House ${tag()}, Road 2`, service_area_ids: ids }));
    await this.admin.approveRole(u.id, 'delivery');
    return u;
  }

  async shopkeeper(name = 'Shopkeeper', options?: Options): Promise<Actor> {
    const u = await this.verified(name, options);
    await json(u.api.post('/shops/apply', { name: `Campus Books ${tag()}`, address: 'Nilkhet, Dhaka', area_id: await u.api.districtId('Dhaka') }));
    await this.admin.approveRole(u.id, 'shop');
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
        async approveRole(userId, role) {
          const a = await fresh();
          const rows = await json<{ id: string; user_id: string; role: string }[]>(a.get('/admin/roles/pending'));
          await json(a.post(`/admin/roles/${rows.find((r) => r.user_id === userId && r.role === role)!.id}/approve`));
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
