/**
 * The real HTTP API, for building the world a spec needs. Requests go through the browser context's own request
 * object, so signing up or logging in here also signs that context's pages in (httpOnly refresh cookie).
 */
import { expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import { newEmail, newNid, newPhone, newTrxId, PASSWORD, pngFile, tag } from './data.ts';
import { totp } from './totp.ts';

export const API = '/api/v1';

export type AccountType = 'user' | 'delivery' | 'shop' | 'admin';
export interface Account { email: string; phone: string; password: string; secret: string; fullName: string; id: string; backupCodes: string[]; accountType: AccountType }
export interface OrderData { id: string; order_no: string; status: string; courier_id: string | null; events: { to_status: string }[] }

export async function json<T = any>(res: APIResponse | Promise<APIResponse>): Promise<T> {
  const r = await res;
  expect(r.ok(), `${r.status()} ${r.url()} ${r.ok() ? '' : await r.text()}`).toBeTruthy();
  return (r.status() === 204 ? undefined : await r.json()) as T;
}

/** The request must be refused with this status and error code. */
export async function refused(res: Promise<APIResponse>, status: number, code: string): Promise<void> {
  const r = await res;
  expect({ status: r.status(), code: (await r.json()).detail?.code }, r.url()).toEqual({ status, code });
}

type Multipart = NonNullable<NonNullable<Parameters<APIRequestContext['post']>[1]>['multipart']>;

export class Api {
  token = '';
  /** Which university sign-ups use: 0 = the first, 1 = another one (for audiences that differ by university). */
  institutionIndex = 0;
  readonly request: APIRequestContext;
  constructor(request: APIRequestContext) {
    this.request = request;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return this.token ? { Authorization: `Bearer ${this.token}`, ...extra } : extra;
  }
  get(url: string, params?: Record<string, string | number | boolean>) {
    return this.request.get(API + url, { headers: this.headers(), params });
  }
  post(url: string, data?: object, headers?: Record<string, string>) {
    return this.request.post(API + url, { headers: this.headers(headers), data });
  }
  put(url: string, data?: object) {
    return this.request.put(API + url, { headers: this.headers(), data });
  }
  /** Money endpoints need one Idempotency-Key per action. */
  money(url: string, data?: object) {
    return this.post(url, data, { 'Idempotency-Key': `e2e-${tag()}${tag()}` });
  }
  upload(url: string, multipart: Multipart) {
    return this.request.post(API + url, { headers: this.headers(), multipart });
  }

  async firstInstitution(): Promise<{ id: string; name_en: string }> {
    return (await json(this.get('/institutions', { limit: this.institutionIndex + 1 })))[this.institutionIndex];
  }
  async districtId(name: string): Promise<string> {
    const rows = await json<{ id: string; name_en: string }[]>(this.get('/areas', { q: name, level: 2 }));
    return rows.find((a) => a.name_en === name)!.id;
  }

  /** The sign-up details of one account type: nothing is sent and no account exists yet. Returns the registration token. */
  async startRegistration(fullName: string, email = newEmail(), phone = newPhone(), type: Exclude<AccountType, 'admin'> = 'user', districts = ['Dhaka']): Promise<string> {
    const common = { account_type: type, email, phone, password: PASSWORD, full_name: fullName, accept_terms: true, language: 'en' };
    let details: object;
    if (type === 'user') {
      details = { profession: 'student', institution_id: (await this.firstInstitution()).id };
    } else {
      const ids = await Promise.all(districts.map((d) => this.districtId(d)));
      details = type === 'delivery'
        ? { delivery: { vehicle: 'motorbike', base_area_id: ids[0], service_area_ids: ids, address: `House ${tag()}, Road 2, Dhaka` } }
        : { shop: { name: `Campus Books ${tag()}`, address: 'Nilkhet Market, Dhaka', area_id: ids[0] } };
    }
    const started = await json(this.post('/auth/register', { ...common, ...details }));
    return started.registration_token;
  }

  /** Sign-up proven with the authenticator app (the shipped default method), as the app does it. */
  async register(fullName: string, email = newEmail(), phone = newPhone(), type: Exclude<AccountType, 'admin'> = 'user', districts = ['Dhaka']): Promise<Account> {
    const registration_token = await this.startRegistration(fullName, email, phone, type, districts);
    const setup = await json(this.post('/auth/register/method', { registration_token, method: 'totp' }));
    const secret: string = setup.totp_secret;
    const done = await json(this.post('/auth/register/totp/confirm', { registration_token, code: await totp(secret) }));
    this.token = done.access_token;
    const me = await json(this.get('/me'));
    return { email, phone, password: PASSWORD, secret, fullName, id: me.id, backupCodes: done.backup_codes, accountType: type };
  }

  async login(who: { email: string; password: string; secret: string; accountType?: AccountType }): Promise<void> {
    this.token = '';
    const first = await json(this.post('/auth/login', { identifier: who.email, password: who.password, account_type: who.accountType ?? 'user' }));
    const done = await json(this.post('/auth/login/verify', { mfa_token: first.mfa_token, method: 'totp', code: await totp(who.secret) }));
    this.token = done.access_token;
  }

  submitKyc(name: string) {
    return this.upload('/kyc', { nid_number: newNid(), name_on_nid: name, date_of_birth: '2001-05-17', front: pngFile('front.png'), back: pngFile('back.png') });
  }

  async createListing(over: Record<string, unknown> = {}): Promise<{ id: string; title: string }> {
    const institution = await this.firstInstitution();
    return json(this.post('/listings', { kind: 'book', title: `Engineering Mathematics ${tag()}`, condition: 'good', price: '450.00', quantity: 2, institution_id: institution.id, area_id: await this.districtId('Dhaka'), ...over }));
  }

  async placeOrder(listingId: string, over: Record<string, unknown> = {}): Promise<OrderData> {
    return json(this.post('/orders', { items: [{ listing_id: listingId, quantity: 1 }], fulfillment: 'delivery', item_payment_method: 'cod', drop_area_id: await this.districtId('Dhaka'), drop_address: 'Hall 3, Room 12', ...over }));
  }

  order(id: string): Promise<OrderData> {
    return json(this.get(`/orders/${id}`));
  }

  async offer(orderId: string, fee: string, minutes: number): Promise<void> {
    await json(this.post('/delivery/rules/ack')); // another spec may have published new rules since the last time
    await json(this.post(`/delivery/requests/${orderId}/offer`, { fee, eta_minutes: minutes }));
  }

  /** The courier's three steps. Without the buyer's code the last one needs a reason (it is written on the timeline). */
  async deliver(orderId: string, code?: string): Promise<void> {
    for (const step of ['picked-up', 'out-for-delivery']) await json(this.post(`/orders/${orderId}/courier/${step}`));
    await json(this.post(`/orders/${orderId}/courier/delivered`, code ? { code } : { no_code_reason: 'buyer was not at home, left with the hall guard' }));
  }

  payFee(orderId: string, from: string, trx = newTrxId()) {
    return this.money(`/orders/${orderId}/fee-payment`, { method: 'bkash', sender_number: from, trx_id: trx });
  }
}
