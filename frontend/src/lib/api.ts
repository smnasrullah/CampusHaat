import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import type { TFunction } from 'i18next';
import { useAuth } from '@/store/auth';
import { isUnreachable, serverStatus } from './serverStatus';
import type { ChatMessage } from './socket';

export const api = axios.create({ baseURL: '/api/v1', withCredentials: true, timeout: 20000 });

api.interceptors.request.use((cfg) => {
  const t = useAuth.getState().token;
  if (t) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});

let refreshing: Promise<string | null> | null = null;

/** A refresh token works once, and using it twice ends the session. Tabs opened together must take turns, so each
 *  sends the cookie the one before it received. (Browsers without Web Locks just send.) */
function oneTabAtATime<T>(run: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return run();
  return navigator.locks.request('ch-refresh', run) as Promise<T>;
}

/** Silent refresh using the httpOnly cookie. Shared promise => concurrent 401s trigger ONE refresh. */
export async function refreshSession(): Promise<string | null> {
  refreshing ??= oneTabAtATime(() => axios.post<{ access_token?: string } | ''>('/api/v1/auth/refresh', null, { withCredentials: true }))
    .then((r) => {
      const token = (r.data || undefined)?.access_token; // 204: nobody is signed in
      if (!token) {
        useAuth.getState().expire();
        return null;
      }
      useAuth.getState().setToken(token);
      return token;
    })
    .catch((err) => {
      // nobody answered: the cookie may well still be good, so this is not a sign-out
      if (isUnreachable(err)) serverStatus.note(err);
      else useAuth.getState().expire();
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

api.interceptors.response.use(
  (r) => r,
  async (err: AxiosError) => {
    const cfg = err.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    const isAuthCall = cfg?.url?.startsWith('/auth/');
    if (err.response?.status === 401 && cfg && !cfg._retry && !isAuthCall) {
      cfg._retry = true;
      const t = await refreshSession();
      if (t) return api(cfg);
    }
    serverStatus.note(err);
    return Promise.reject(err);
  },
);

export function errorCode(err: unknown): string {
  const e = err as AxiosError<{ detail?: { code?: string } | { msg: string }[] | string }>;
  if (!e.response) return 'network';
  const d = e.response.data?.detail;
  if (d && typeof d === 'object' && !Array.isArray(d) && 'code' in d && d.code) return d.code;
  if (e.response.status === 422) return 'validation_error';
  if ([502, 503, 504].includes(e.response.status)) return 'network'; // a proxy answered for a server that is not there
  if (e.response.status >= 500) return 'server_error';
  return 'generic';
}

type ErrorDetail = { detail?: { request_id?: unknown; fields?: unknown } };
const responseOf = (err: unknown) => (err as AxiosError<ErrorDetail> | undefined)?.response;

/** The id the server gave this request (X-Request-ID): what to quote so the failure can be found in its log. */
export function requestId(err: unknown): string | null {
  const r = responseOf(err);
  const id = r?.data?.detail?.request_id ?? r?.headers?.['x-request-id'];
  return typeof id === 'string' && id ? id : null;
}

export interface FieldError { field: string; code: string }
/** What a validation_error answer says about each field (backend core/diagnostics.py). */
export function fieldErrors(err: unknown): FieldError[] {
  const fields = responseOf(err)?.data?.detail?.fields;
  return Array.isArray(fields) ? (fields as FieldError[]) : [];
}

/** Seconds to wait before trying again, from a 429's Retry-After header (null when there is none). */
export function retryAfter(err: unknown): number | null {
  const raw = (err as AxiosError).response?.headers?.['retry-after'];
  const s = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(s) && s > 0 ? s : null;
}

/** For the browser console: enough to debug with, and never the token, the query string or the bodies. */
export function technicalDetail(err: unknown): string {
  const e = err as Partial<AxiosError>;
  if (!e.isAxiosError) return String(err);
  const path = e.config?.url?.split('?')[0] ?? '';
  return `${e.config?.method?.toUpperCase() ?? ''} ${path} -> ${e.response?.status ?? 'no answer'} (${e.code}: ${e.message})`;
}

/** Human message in the current language; falls back to generic. A server problem quotes its reference id. */
export function errorMessage(err: unknown, t: TFunction): string {
  const code = errorCode(err);
  if (code === 'server_error' || code === 'internal_error') { // internal_error: an API older than request ids
    const id = requestId(err);
    return id ? t('errors.server_error_ref', { id }) : t('errors.server_error');
  }
  const msg = t(`errors.${code}`, { defaultValue: '' });
  return msg || t('errors.generic');
}

// ---- shared API types (keep in sync with backend/app/schemas/api.py) ----
/** GET /auth/methods: every way of verifying the server knows, in config order; `enabled` is the admin's switch. */
export interface VerificationMethodInfo { key: string; enabled: boolean }
export interface Area { id: string; parent_id: string | null; level: number; name_en: string; name_bn: string | null; slug: string }
export interface LocalName { name_en: string; name_bn: string | null }
export interface Institution { id: string; name_en: string; name_bn: string | null; short_name: string | null; kind: string; city: string | null; area_id: string | null; slug: string; district?: LocalName | null }
export interface Category { id: string; parent_id: string | null; kind: 'book' | 'instrument'; name_en: string; name_bn: string; slug: string }
export interface ListingImage { id: string; position: number; url: string; thumb_url: string }
/** What every listing answer holds, for members and for guests (backend schemas/public.py). */
export interface ListingBase {
  id: string; kind: 'book' | 'instrument'; category_id: string | null; title: string; description: string;
  condition: 'new' | 'like_new' | 'good' | 'fair'; price: string; quantity: number; status: string; institution_id: string | null; department: string | null;
  course_code: string | null; author: string | null; isbn: string | null; edition: string | null; publisher: string | null; brand: string | null;
  images: ListingImage[]; rating: number; rating_count: number; created_at: string;
  /** Named by the list endpoints (/listings, /listings/by-category) and by every guest answer. */
  institution?: LocalName | null; district?: LocalName | null;
}
export interface Listing extends ListingBase { seller_id: string; shop_id: string | null; area_id: string | null; attributes: Record<string, unknown> }
/** GET /listings/{id} without an account: the seller is a first name and a rating, never an id. */
export interface PublicListing extends ListingBase { seller: { first_name: string; rating: number; rating_count: number }; shop_slug?: string | null }
export const isMemberListing = (l: ListingBase): l is Listing => 'seller_id' in l;
/** GET /public/postings: the teaser of a public job post. */
export interface PublicPosting {
  id: string; post_type: 'job' | 'task' | 'project'; title: string; description_excerpt: string; skills: string[]; budget_min: string | null;
  budget_max: string | null; institution_name: LocalName | null; created_at: string; proposal_count: '0' | '1–5' | '5+';
}
export interface MyListing extends Listing {
  updated_at: string; view_count: number; orders_count: number; open_orders: number; wishlist_count: number; removed_reason: string | null; archived_at: string | null; low_stock_at: number | null;
}
export interface MyListings { items: MyListing[]; total: number; page: number; page_size: number; summary: { active: number; stock_value: string; orders_in_progress: number; needs_attention: number } }
export interface CategorySection { category: Category; total: number; items: Listing[] }
export interface CartLine { quantity: number; listing: Listing }
export interface Participant {
  avatar_url?: string | null;
  id: string; name: string; account_type: 'user' | 'delivery' | 'shop' | 'admin'; online: boolean; blocked_by_me: boolean;
  /** only when both sides show "last seen" and they are offline */
  last_seen_at?: string | null;
}
export interface Conversation {
  id: string; kind: 'direct' | 'listing' | 'order' | 'posting' | 'contract' | 'support'; context_id: string | null; last_message_at: string | null;
  title: string | null; context_label: string | null; unread: number; last_message: ChatMessage | null; participants: Participant[]; can_send: boolean;
  request_state: 'none' | 'pending' | 'accepted' | 'declined'; requested_by_me: boolean; muted_until: string | null;
  last_seq: number; my_read_seq: number; others_delivered_seq: number;
  /** null = the other side hides read receipts */
  others_read_seq: number | null;
}
export interface Person { id: string; name: string; account_type: 'user' | 'delivery' | 'shop' | 'admin'; institution: string | null }
export interface ChatSettings { read_receipts: boolean; show_online: boolean; show_typing: boolean; show_last_seen: boolean }
export interface MessageReceipt { delivered_at: string | null; read_at: string | null }
export interface SupportRow { id: string; account_id: string; account_name: string; account_type: Participant['account_type']; last_message_at: string | null; waiting: boolean }
export type SupportReportStatus = 'open' | 'in_progress' | 'resolved';
/** A line of the admin Inbox -> Reports queue (GET /admin/support/reports). Never carries the report's text. */
export interface SupportReportRow {
  id: string; conversation_id: string; account_id: string; account_name: string; account_type: Participant['account_type'];
  category: 'bug' | 'payment' | 'delivery' | 'account' | 'abuse' | 'other'; status: SupportReportStatus; assignee_id: string | null; assignee_name: string | null;
  created_at: string; updated_at: string; resolved_at: string | null;
}
export interface Page<T> { items: T[]; total: number; page: number; page_size: number }
export interface OrderEvent { from_status: string | null; to_status: string; note: string | null; created_at: string; actor_id: string | null }
export interface Order {
  id: string; order_no: string; buyer_id: string; seller_id: string; shop_id: string | null; courier_id: string | null; status: string; fulfillment: 'delivery' | 'pickup';
  item_payment_method: string; items_total: string; delivery_fee: string; commission_percent: string; released_at: string | null;
  pickup_area_id: string | null; drop_area_id: string | null; buyer_note: string | null;
  selected_offer_id: string | null; created_at: string; items: { listing_id: string; title_snapshot: string; unit_price: string; quantity: number }[]; events: OrderEvent[];
  /** only for the order's courier */
  courier_net?: string | null;
}
/** An order open for offers, as couriers see it: no people, notes or history. */
export type CourierRequest = Pick<Order, 'id' | 'order_no' | 'status' | 'fulfillment' | 'item_payment_method' | 'items_total' | 'pickup_area_id' | 'drop_area_id' | 'created_at'> & {
  items: { title_snapshot: string; quantity: number }[];
};
// ---- money (amounts are exact decimal strings from the API; never do arithmetic on them for money decisions)
export interface Payment { id: string; order_id: string | null; purpose: string; method: string; amount: string; fee_amount: string; items_amount: string; trx_id: string | null; status: string; reject_reason: string | null; verified_at: string | null; created_at: string; channel: 'manual' | 'api'; gateway_status: string | null }
export interface AdminPayment extends Payment { order_no: string | null; payer_name: string; earlier_rejections: { trx_id: string | null; reason: string | null; at: string }[] }
export interface PaymentMethodInfo { method: 'bkash' | 'nagad'; mode: 'manual' | 'api'; number: string | null }
export interface Refund { id: string; order_id: string; from_status: string; status: string; item_refund: string; fee_bearer: string; buyer_amount: string; reason: string; reject_reason: string | null; method: string | null; trx_id: string | null; created_at: string; approved_at: string | null; paid_at: string | null; gateway_refund: boolean }
export interface Payout { id: string; payee_id: string; payee_kind: 'courier' | 'seller'; amount: string; method: string; status: string; trx_id: string; paid_at: string; failed_at?: string | null }
/** Only admins see why a payout failed. */
export interface AdminPayout extends Payout { failed_reason: string | null }
export interface OrderMoney { amount_due: string; fee: string; items_via_platform: string; held: string; released_at: string | null; payments: Payment[]; refunds: Refund[]; my_earning: string | null; release_after_hours: number }
export interface Wallet { courier_balance: string; seller_balance: string; payout_minimum: string; payout_account: { method: string; number: string; confirmed_at: string } | null; payouts: Payout[] }

/** Idempotency-Key header for money endpoints. Keep ONE key per user action and reuse it on retry; renew after success. */
export const newIdemKey = (): string => crypto.randomUUID();
export const idem = (key: string) => ({ headers: { 'Idempotency-Key': key } });

export interface Offer { id: string; order_id: string; courier_id: string; fee: string; eta_minutes: number; note: string | null; status: string; courier_name?: string | null; courier_rating?: number | null; courier_deliveries?: number | null }
export interface Posting {
  id: string; poster_id: string; post_type: 'job' | 'task' | 'project'; visibility: string; title: string; description: string; skills: string[]; budget_type: string;
  budget_min: string | null; budget_max: string | null; deadline: string | null; status: string; team_size: number; created_at: string;
}
export interface Proposal {
  id: string; posting_id: string; freelancer_id: string; cover_letter: string; bid_amount: string; eta_days: number; status: string; created_at: string;
  freelancer_name: string; freelancer_username: string | null; freelancer_rating: number; contract_id: string | null;
}
export interface SentProposal extends Proposal { posting_title: string; posting_status: string; poster_name: string; can_open: boolean }
/** My own posts also say how many applied. */
export interface MyPosting extends Posting { proposals: number; new_proposals: number }
export interface PostingDetail extends Posting { poster_name: string; hired: number; invited_me: boolean; my_proposal: Proposal | null }
export type InviteBody = { username?: string; email?: string };
export interface Invite { id: string; kind: 'username' | 'email'; label: string; name: string | null }
export interface UserLookup { username: string; name: string }
export interface SavedSearch { id: string; name: string; filters: Record<string, string | number | null> }
export interface ContractSummary {
  id: string; posting_id: string; client_id: string; freelancer_id: string; amount: string; status: string; created_at: string;
  title: string; client_name: string; freelancer_name: string; milestones: Partial<Record<string, number>>;
}
export interface Submission { id: string; note: string; created_at: string; files: { name: string; size: number }[] }
export interface Milestone {
  id: string; title: string; description: string | null; amount: string; due_date: string | null; status: string; proposed_by: 'client' | 'freelancer' | null;
  approved_at: string | null; paid_method: string | null; paid_trx_id: string | null; paid_at: string | null; payment_confirmed_at: string | null; submissions: Submission[];
}
export interface ContractWorkspace extends ContractSummary {
  my_role: 'client' | 'freelancer' | null; conversation_id: string | null; closed_at: string | null; agreed_total: string; paid_total: string; can_close: boolean; can_cancel: boolean;
  dispute: { opened_at: string; opened_by: string | null; reason: string | null; resolution_note: string | null; mine: boolean } | null;
  milestone_list: Milestone[];
  events: { action: string; actor: string | null; milestone_id: string | null; note: string | null; created_at: string }[];
  reviews: { rating: number; comment: string | null; reviewer_name: string | null; mine: boolean; created_at: string }[];
}
