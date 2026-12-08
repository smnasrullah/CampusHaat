import { create } from 'zustand';

/** One account = one type. The same Gmail / phone may hold one account of each type, each with its own sign-in. */
export type AccountType = 'user' | 'shop' | 'delivery' | 'admin';
/** The skins of index.css [data-role] follow the account type. */
export type RoleName = AccountType;
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export interface Me {
  id: string;
  email: string;
  phone: string;
  full_name: string;
  username: string | null;
  status: 'pending_verify' | 'pending_kyc' | 'active' | 'suspended' | 'blocked' | 'closed' | 'deactivated';
  account_type: AccountType;
  /** delivery / shop: the admin's decision on the account (after its NID). Null for user and admin accounts. */
  approval_status: ApprovalStatus | null;
  must_change_password: boolean;
  /** The Gmail address was proven with a code (sign-up, adding Gmail codes, or a claim). */
  email_verified?: boolean;
  kyc_deadline: string | null;
  profile: { profession: string | null; institution_id: string | null; department: string | null; bio: string | null; skills: string[]; language: string; theme: string; avatar_url?: string | null } | null;
  rating_as_seller: number;
  rating_as_buyer: number;
  rating_count: number;
}

interface AuthState {
  token: string | null; // access token lives in memory only (never localStorage) -> not stealable via XSS storage dumps
  me: Me | null;
  ready: boolean; // finished the first silent refresh
  setToken: (t: string | null) => void;
  setMe: (m: Me | null) => void;
  setReady: () => void;
  clear: () => void;
}

// the old workspace switcher remembered its choice here; accounts have one type now
try {
  localStorage.removeItem('ch-ws');
} catch {
  /* ignore */
}

export const useAuth = create<AuthState>((set) => ({
  token: null,
  me: null,
  ready: false,
  setToken: (token) => set({ token }),
  setMe: (me) => set({ me }),
  setReady: () => set({ ready: true }),
  clear: () => set({ token: null, me: null }),
}));

/** Where each account type lives. */
export const HOME: Record<AccountType, string> = { user: '/app', shop: '/shop', delivery: '/delivery', admin: '/admin' };
/** Sign-in and sign-up pages per type (admins are created by an admin: no sign-up). */
export const LOGIN_PATH: Record<AccountType, string> = { user: '/login', delivery: '/delivery/login', shop: '/shop/login', admin: '/admin/login' };
export const REGISTER_PATH: Record<Exclude<AccountType, 'admin'>, string> = { user: '/register', delivery: '/delivery/register', shop: '/shop/register' };

/** A student / teacher account that may buy, sell, post and take jobs (it is ACTIVE once verified, no NID). */
export const isMember = (me: Me | null | undefined): me is Me => !!me && me.account_type === 'user' && me.status === 'active';

/** Delivery / shop: still waiting for the NID check or the admin's approval -> the onboarding screen. */
export const needsOnboarding = (me: Me): boolean =>
  (me.account_type === 'delivery' || me.account_type === 'shop') && (me.status !== 'active' || me.approval_status !== 'approved');
