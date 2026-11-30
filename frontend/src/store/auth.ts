import { create } from 'zustand';

export type RoleName = 'user' | 'shop' | 'delivery' | 'admin';

export interface Me {
  id: string;
  email: string;
  phone: string;
  full_name: string;
  username: string | null;
  status: 'pending_verify' | 'pending_kyc' | 'active' | 'suspended' | 'blocked' | 'closed';
  roles: RoleName[];
  must_change_password: boolean;
  /** The Gmail address was proven with a code (sign-up, adding Gmail codes, or a claim). */
  email_verified?: boolean;
  kyc_deadline: string | null;
  profile: { profession: string; institution_id: string | null; department: string | null; bio: string | null; skills: string[]; language: string; theme: string } | null;
  rating_as_seller: number;
  rating_as_buyer: number;
  rating_count: number;
}

interface AuthState {
  token: string | null; // access token lives in memory only (never localStorage) -> not stealable via XSS storage dumps
  me: Me | null;
  ready: boolean; // finished the first silent refresh
  workspace: RoleName;
  setToken: (t: string | null) => void;
  setMe: (m: Me | null) => void;
  setReady: () => void;
  setWorkspace: (w: RoleName) => void;
  clear: () => void;
}

const savedWs = (() => {
  try {
    return (localStorage.getItem('ch-ws') as RoleName) || 'user';
  } catch {
    return 'user' as RoleName;
  }
})();

export const useAuth = create<AuthState>((set) => ({
  token: null,
  me: null,
  ready: false,
  workspace: savedWs,
  setToken: (token) => set({ token }),
  setMe: (me) => set({ me }),
  setReady: () => set({ ready: true }),
  setWorkspace: (workspace) => {
    try {
      localStorage.setItem('ch-ws', workspace);
    } catch {
      /* ignore */
    }
    set({ workspace });
  },
  clear: () => set({ token: null, me: null }),
}));

export const WORKSPACE_HOME: Record<RoleName, string> = { user: '/app', shop: '/shop', delivery: '/delivery', admin: '/admin' };
