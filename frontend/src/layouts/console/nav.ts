/** What each console's sidebar, phone bar and command palette list. One place, so they never disagree. */
import {
  BadgeCheck, BellRing, Briefcase, Heart, MessageSquare, ShoppingCart, UserCog, ClipboardList, CreditCard, FileClock, Flag, Gavel, Handshake, KeyRound, LayoutDashboard, LifeBuoy, Mail, Package, PlusCircle, Scale, ScrollText, ShieldCheck, Store, Truck, Undo2, Users, Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { RoleName } from '@/store/auth';

export interface NavItem {
  to: string;
  /** i18n key of the label */
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** key into the console's live counts: a red number on the item */
  badge?: string;
  /** shown in the phone's bottom bar (the first four of the console; the rest open from "More") */
  bar?: boolean;
}
export interface NavGroup { title?: string; items: NavItem[] }
export interface QuickAction { to: string; label: string; icon: LucideIcon }

const item = (to: string, label: string, icon: LucideIcon, extra: Partial<NavItem> = {}): NavItem => ({ to, label, icon, ...extra });

export const NAV: Record<Exclude<RoleName, 'user'>, NavGroup[]> = {
  delivery: [{ items: [
    item('/delivery', 'nav.dashboard', LayoutDashboard, { end: true, bar: true }),
    item('/delivery/requests', 'nav.requests', Truck, { badge: 'requests', bar: true }),
    item('/delivery/jobs', 'nav.myJobs', ClipboardList, { badge: 'jobs', bar: true }),
    item('/delivery/earnings', 'nav.earnings', Wallet, { bar: true }),
    item('/delivery/rules', 'nav.rules', ScrollText, { badge: 'rules' }),
  ] }],
  shop: [{ items: [
    item('/shop', 'nav.queue', LayoutDashboard, { end: true, badge: 'new', bar: true }),
    item('/shop/orders', 'nav.shopOrders', Package, { bar: true }),
    item('/shop/listings', 'nav.listings', Store, { badge: 'lowStock', bar: true }),
    item('/shop/sell', 'nav.sell', PlusCircle, { bar: true }),
  ] }],
  admin: [
    { items: [item('/admin', 'nav.dashboard', LayoutDashboard, { end: true, bar: true })] },
    { title: 'nav.group.review', items: [
      item('/admin/kyc', 'nav.kyc', BadgeCheck, { badge: 'kyc_pending', bar: true }),
      item('/admin/applications', 'nav.applications', Handshake, { badge: 'applications_pending' }),
      item('/admin/payments', 'nav.payments', CreditCard, { badge: 'payments_to_verify', bar: true }),
      item('/admin/payouts', 'nav.payouts', Wallet, { badge: 'payouts_pending' }),
      item('/admin/refunds', 'nav.refunds', Undo2, { badge: 'refunds_pending' }),
      item('/admin/recovery', 'nav.recovery', KeyRound, { badge: 'recovery_pending' }),
      item('/admin/email-claims', 'nav.emailClaims', Mail, { badge: 'email_claims_pending' }),
    ] },
    { title: 'nav.group.people', items: [
      item('/admin/users', 'nav.users', Users),
      item('/admin/reports', 'nav.reports', Flag, { badge: 'reports_open' }),
      item('/admin/support', 'nav.support', LifeBuoy, { badge: 'support_open' }),
      item('/admin/contracts', 'nav.disputes', Gavel, { badge: 'contract_disputes' }),
    ] },
    { title: 'nav.group.platform', items: [
      item('/admin/orders', 'admin.orders', Package, { bar: true }),
      item('/admin/reconciliation', 'nav.reconciliation', Scale),
      item('/admin/rules', 'nav.rules', ScrollText),
      item('/admin/audit', 'nav.audit', FileClock),
      item('/admin/admins', 'admin.createAdmin', ShieldCheck),
    ] },
  ],
};

/** A student / teacher account: the menu beside its pages (inside the storefront layout). */
export const USER_NAV: NavGroup[] = [
  { items: [item('/app', 'nav.dashboard', LayoutDashboard, { end: true })] },
  { title: 'nav.group.shopping', items: [
    item('/app/orders', 'nav.orders', Package, { badge: 'orders' }),
    item('/app/cart', 'nav.cart', ShoppingCart),
    item('/app/wishlist', 'nav.wishlist', Heart),
    item('/app/sell', 'nav.sell', PlusCircle),
  ] },
  { title: 'nav.group.work', items: [
    item('/app/posts', 'nav.myPosts', Briefcase),
    item('/app/contracts', 'nav.contracts', Handshake),
  ] },
  { title: 'nav.group.account', items: [
    item('/app/messages', 'nav.messages', MessageSquare, { badge: 'messages' }),
    item('/app/wallet', 'nav.wallet', Wallet),
    item('/app/profile', 'nav.profile', UserCog),
    item('/app/settings/notifications', 'nav.notificationSettings', BellRing),
    item('/app/settings/sessions', 'nav.security', ShieldCheck),
  ] },
];
export const USER_ACTIONS: QuickAction[] = [
  { to: '/app/sell', label: 'nav.sell', icon: PlusCircle },
  { to: '/app/posts/new', label: 'dash.user.postJob', icon: Briefcase },
  { to: '/browse', label: 'nav.browse', icon: ShoppingCart },
];

/** Jump-to actions beyond the pages themselves (the command palette's "Do" group). */
export const ACTIONS: Record<Exclude<RoleName, 'user'>, QuickAction[]> = {
  delivery: [{ to: '/delivery/requests', label: 'palette.seeRequests', icon: Truck }],
  shop: [{ to: '/shop/sell', label: 'shop.addListing', icon: PlusCircle }],
  admin: [
    { to: '/admin/kyc', label: 'palette.reviewKyc', icon: BadgeCheck },
    { to: '/admin/payments', label: 'palette.verifyPayments', icon: CreditCard },
    { to: '/admin/admins', label: 'admin.createAdmin', icon: ShieldCheck },
  ],
};

export const flat = (groups: NavGroup[]) => groups.flatMap((g) => g.items);

/** The item whose page this path belongs to (the longest matching prefix), for the breadcrumb and the highlighted tab. */
export function itemFor(groups: NavGroup[], pathname: string): NavItem | undefined {
  return flat(groups).filter((i) => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(`${i.to}/`))).sort((a, b) => b.to.length - a.to.length)[0];
}
