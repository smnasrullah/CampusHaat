/**
 * What each account type's shell shows: the top bar's primary links, the "All features" drawer (groups), the phone's
 * bottom bar and the command palette's actions. One object per account type; the shell (AppShell) only draws it, so
 * the sidebar, the phone bar, the "More" sheet and the palette never disagree. Phase 23 role prompts edit only this.
 */
import { BadgeCheck, BarChart3, Bell, Boxes, Briefcase, CircleHelp, ClipboardList, Compass, CreditCard, FileClock, FileSpreadsheet, FileText, Flag, Gavel, Handshake, Heart, Inbox, KeyRound, LayoutDashboard, LifeBuoy, Mail, MessageSquare, MessageSquareText, Package, PackageCheck, PackageOpen, PencilLine, PlusCircle, Power, Receipt, Scale, ScrollText, Send, ShieldCheck, ShoppingCart, Star, Store, Tags, TriangleAlert, Trophy, Truck, Undo2, Users, Wallet, type LucideIcon } from 'lucide-react';
import { SETTINGS_TABS, settingsPath } from '@/pages/settings/tabs';
import type { AccountType } from '@/store/auth';

export interface NavItem {
  to: string;
  /** i18n key of the label */
  label: string;
  icon: LucideIcon;
  /** match the path exactly (a console's first page) */
  end?: boolean;
  /** key into the shell's live counts: a number on the item */
  badge?: string;
  /** one of the (at most four) items of the phone's bottom bar; the rest open from "More" */
  bar?: boolean;
  /** a shorter label for the top bar */
  short?: string;
  /** not a page: opens the report dialog, or the feedback form in a new tab (`to` is then just a unique key) */
  kind?: 'report' | 'feedback';
}
export interface NavGroup { id: string; title?: string; items: NavItem[] }
export interface QuickAction { to: string; label: string; icon: LucideIcon }
export interface NavConfig {
  /** the account type's first page */
  home: string;
  /** i18n key: the console's name (sidebar heading, breadcrumb root) */
  title: string;
  /** paths of the items shown as links in the top bar on wide screens */
  primary: string[];
  groups: NavGroup[];
  /** the command palette's "Do" group */
  actions: QuickAction[];
}

const item = (to: string, label: string, icon: LucideIcon, extra: Partial<NavItem> = {}): NavItem => ({ to, label, icon, ...extra });

const settings = (): NavGroup => ({ id: 'settings', title: 'nav.group.settings', items: SETTINGS_TABS.map((s) => item(settingsPath(s.slug), s.label, s.icon)) });

/** Delivery, shop and admin: their messages, wallet, and each Settings tab (so the drawer's filter finds "Privacy"). */
const account = (): NavGroup[] => [
  { id: 'account', title: 'nav.group.account', items: [
    item('/app/messages', 'nav.messages', MessageSquare, { badge: 'messages' }),
    item('/app/notifications', 'nav.notifications', Bell, { badge: 'notifications' }),
    item('/app/wallet', 'nav.wallet', Wallet),
  ] },
  settings(),
];

const legal = (): NavItem[] => [
  item('/help', 'help.title', CircleHelp),
  item('/terms', 'nav.terms', FileText),
  item('/privacy', 'nav.privacyPolicy', ShieldCheck),
  item('#report', 'nav.reportAdmin', Flag, { kind: 'report' }),
  item('#feedback', 'nav.feedbackForm', MessageSquareText, { kind: 'feedback' }),
];

export const navConfig: Record<AccountType, NavConfig> = {
  user: {
    home: '/app',
    title: 'nav.account',
    primary: ['/browse', '/jobs', '/app/sell', '/app/orders'],
    groups: [
      { id: 'main', items: [item('/app', 'nav.dashboard', LayoutDashboard, { end: true, bar: true })] },
      { id: 'buy', title: 'nav.group.buy', items: [
        item('/browse', 'nav.browse', Compass),
        item('/app/cart', 'nav.cart', ShoppingCart),
        item('/app/wishlist', 'nav.wishlist', Heart),
        item('/app/orders', 'nav.myOrdersTracking', Package, { badge: 'orders', bar: true, short: 'nav.orders' }),
        item('/app/reviews', 'nav.myReviews', Star),
      ] },
      { id: 'sell', title: 'nav.group.sell', items: [
        item('/app/listings', 'nav.myListings', Store, { bar: true }),
        item('/app/sell', 'nav.sellItem', PlusCircle, { bar: true, short: 'nav.sell' }),
        item('/app/sales', 'nav.salesOrders', Receipt, { badge: 'sales' }),
        item('/app/wallet', 'nav.earnings', Wallet),
      ] },
      { id: 'jobs', title: 'nav.group.jobs', items: [
        item('/jobs', 'nav.jobBoard', Briefcase, { short: 'nav.jobs' }),
        item('/app/posts/new', 'nav.postJob', PencilLine),
        item('/app/posts', 'nav.myPosts', ClipboardList),
        item('/app/proposals', 'nav.proposalsSent', Send),
        item('/app/contracts', 'nav.contracts', Handshake),
      ] },
      { id: 'messages', title: 'nav.group.messages', items: [
        item('/app/messages', 'nav.messages', MessageSquare, { badge: 'messages' }),
        item('/app/notifications', 'nav.notifications', Bell, { badge: 'notifications' }),
      ] },
      settings(),
      { id: 'help', title: 'nav.group.help', items: legal() },
    ],
    actions: [
      { to: '/app/sell', label: 'nav.sellItem', icon: PlusCircle },
      { to: '/app/posts/new', label: 'dash.user.postJob', icon: Briefcase },
      { to: '/browse', label: 'nav.browse', icon: ShoppingCart },
    ],
  },
  delivery: {
    home: '/delivery',
    title: 'delivery.console',
    primary: ['/delivery/requests', '/delivery/jobs', '/delivery/earnings', '/delivery/rules'],
    groups: [
      { id: 'main', items: [item('/delivery', 'nav.dashboard', LayoutDashboard, { end: true, bar: true })] },
      { id: 'work', title: 'nav.group.work', items: [
        item('/delivery/requests', 'nav.requestsArea', Truck, { badge: 'requests', bar: true, short: 'nav.requestsShort' }),
        item('/delivery/offers', 'nav.myOffers', Send),
        item('/delivery/jobs', 'nav.activeDeliveries', ClipboardList, { badge: 'jobs', bar: true, short: 'nav.jobsShort' }),
        item('/delivery/history', 'nav.history', FileClock),
      ] },
      { id: 'money', title: 'nav.group.money', items: [
        item('/delivery/earnings', 'nav.earnings', Wallet, { bar: true }),
        item('/delivery/earnings/pending', 'nav.pendingPayouts', Receipt),
        item('/delivery/earnings/paid', 'nav.paidPayouts', CreditCard),
      ] },
      { id: 'profile', title: 'nav.group.profile', items: [
        item('/delivery/profile', 'nav.areasVehicle', PencilLine),
        item('/delivery/availability', 'nav.availability', Power),
      ] },
      { id: 'verification', title: 'nav.group.verification', items: [
        item('/delivery/status', 'nav.nidStatus', BadgeCheck),
        item('/delivery/rules', 'nav.rules', ScrollText, { badge: 'rules', short: 'nav.rulesShort' }),
      ] },
      { id: 'messages', title: 'nav.group.messages', items: [
        item('/app/messages', 'nav.messages', MessageSquare, { badge: 'messages' }),
        item('/app/notifications', 'nav.notifications', Bell, { badge: 'notifications' }),
      ] },
      settings(),
      { id: 'help', title: 'nav.group.help', items: [item('/delivery/help', 'nav.courierHelp', LifeBuoy), ...legal()] },
    ],
    actions: [{ to: '/delivery/requests', label: 'palette.seeRequests', icon: Truck }],
  },
  shop: {
    home: '/shop',
    title: 'shop.console',
    primary: ['/shop/orders', '/shop/listings', '/shop/inventory', '/app/messages'],
    groups: [
      { id: 'main', items: [item('/shop', 'nav.dashboard', LayoutDashboard, { end: true })] },
      { id: 'orders', title: 'nav.group.orders', items: [
        item('/shop/orders', 'nav.shopOrders', Package, { bar: true }),
        item('/shop/orders/incoming', 'nav.incoming', Inbox, { badge: 'new' }),
        item('/shop/orders/preparing', 'nav.preparing', PackageOpen),
        item('/shop/orders/ready', 'nav.readyPickup', PackageCheck),
        item('/shop/orders/delivery', 'nav.deliveryOrders', Truck),
        item('/shop/orders/history', 'nav.orderHistory', FileClock),
      ] },
      { id: 'catalogue', title: 'nav.group.catalogue', items: [
        item('/shop/listings', 'nav.listings', Store, { bar: true }),
        item('/shop/sell', 'nav.addItem', PlusCircle),
        item('/shop/import', 'nav.importItems', FileSpreadsheet),
        item('/shop/categories', 'nav.categories', Tags),
      ] },
      { id: 'inventory', title: 'nav.group.inventory', items: [
        item('/shop/inventory', 'nav.inventory', Boxes, { end: true, bar: true }),
        item('/shop/inventory/low', 'nav.lowStock', TriangleAlert, { badge: 'lowStock' }),
      ] },
      { id: 'insights', title: 'nav.group.insights', items: [
        item('/shop/insights', 'nav.sales', BarChart3, { end: true }),
        item('/shop/insights/items', 'nav.topItems', Trophy),
        item('/shop/insights/customers', 'nav.customers', Users),
      ] },
      { id: 'shop', title: 'nav.group.shopProfile', items: [
        item('/shop/profile', 'nav.shopProfile', Store),
        item('/shop/status', 'nav.approval', BadgeCheck),
      ] },
      { id: 'messages', title: 'nav.group.messages', items: [
        item('/app/messages', 'nav.messages', MessageSquare, { badge: 'messages', bar: true }),
        item('/app/notifications', 'nav.notifications', Bell, { badge: 'notifications' }),
      ] },
      { id: 'account', title: 'nav.group.account', items: [item('/app/wallet', 'nav.wallet', Wallet)] },
      settings(),
      { id: 'help', title: 'nav.group.help', items: [item('/shop/help', 'nav.shopHelp', LifeBuoy), ...legal()] },
    ],
    actions: [{ to: '/shop/sell', label: 'shop.addListing', icon: PlusCircle }],
  },
  admin: {
    home: '/admin',
    title: 'admin.console',
    primary: ['/admin/kyc', '/admin/payments', '/admin/orders'],
    groups: [
      { id: 'main', items: [item('/admin', 'nav.dashboard', LayoutDashboard, { end: true, bar: true })] },
      { id: 'review', title: 'nav.group.review', items: [
        item('/admin/kyc', 'nav.kyc', BadgeCheck, { badge: 'kyc_pending', bar: true }),
        item('/admin/applications', 'nav.applications', Handshake, { badge: 'applications_pending' }),
        item('/admin/payments', 'nav.payments', CreditCard, { badge: 'payments_to_verify', bar: true }),
        item('/admin/payouts', 'nav.payouts', Wallet, { badge: 'payouts_pending' }),
        item('/admin/refunds', 'nav.refunds', Undo2, { badge: 'refunds_pending' }),
        item('/admin/recovery', 'nav.recovery', KeyRound, { badge: 'recovery_pending' }),
        item('/admin/email-claims', 'nav.emailClaims', Mail, { badge: 'email_claims_pending' }),
      ] },
      { id: 'people', title: 'nav.group.people', items: [
        item('/admin/users', 'nav.users', Users),
        item('/admin/reports', 'nav.reports', Flag, { badge: 'reports_open' }),
        item('/admin/support', 'nav.support', LifeBuoy, { badge: 'support_open' }),
        item('/admin/contracts', 'nav.disputes', Gavel, { badge: 'contract_disputes' }),
      ] },
      { id: 'platform', title: 'nav.group.platform', items: [
        item('/admin/orders', 'admin.orders', Package, { bar: true }),
        item('/admin/reconciliation', 'nav.reconciliation', Scale),
        item('/admin/rules', 'nav.rules', ScrollText),
        item('/admin/audit', 'nav.audit', FileClock),
        item('/admin/admins', 'admin.createAdmin', ShieldCheck),
      ] },
      ...account(),
    ],
    actions: [
      { to: '/admin/kyc', label: 'palette.reviewKyc', icon: BadgeCheck },
      { to: '/admin/payments', label: 'palette.verifyPayments', icon: CreditCard },
      { to: '/admin/admins', label: 'admin.createAdmin', icon: ShieldCheck },
    ],
  },
};

export const flat = (groups: NavGroup[]) => groups.flatMap((g) => g.items);
export const allItems = (c: NavConfig) => flat(c.groups);
export const primaryItems = (c: NavConfig) => c.primary.map((to) => allItems(c).find((i) => i.to === to)).filter((i): i is NavItem => !!i);

/** Is this item the page on screen? (the longest matching prefix wins, so /app does not light up on /app/orders) */
const matches = (i: NavItem, pathname: string) => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(`${i.to}/`));
export function itemFor(c: NavConfig, pathname: string): NavItem | undefined {
  return allItems(c).filter((i) => matches(i, pathname)).sort((a, b) => b.to.length - a.to.length)[0];
}
