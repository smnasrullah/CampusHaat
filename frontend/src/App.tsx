import { lazy } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Loading } from '@/components/ui';
import { AdminLayout, AuthLayout, DeliveryLayout, PublicLayout, ShopLayout, SignedInLayout } from '@/layouts';
import { HomePage } from '@/pages/public/HomePage';
import { BrowsePage, ListingDetailPage, UniversitiesPage } from '@/pages/public/PublicPages';
import { SettingsMoved } from '@/pages/settings/moved';
import { HOME, LOGIN_PATH, needsOnboarding, useAuth, type AccountType } from '@/store/auth';

// The marketplace's public pages ship in the main bundle; everything else arrives when it is first opened.
// Role consoles are separate chunks: a student never downloads the admin code.
const pick = <M, K extends keyof M>(loader: () => Promise<M>, k: K) =>
  lazy(() => loader().then((m) => ({ default: m[k] as React.ComponentType })));

const authM = () => import('@/pages/auth/AuthPages');
const recoverM = () => import('@/pages/auth/RecoveryPages');
const jobsM = () => import('@/pages/public/JobsPages');
const legalM = () => import('@/pages/public/LegalPages');
const userM = () => import('@/pages/user/UserPages');
const savedM = () => import('@/pages/user/SavedPages');
const contractM = () => import('@/pages/user/ContractPages');
const orderM = () => import('@/pages/user/OrderPages');
const adminM = () => import('@/pages/admin/AdminPages');
const delivM = () => import('@/pages/delivery/DeliveryPages');
const shopM = () => import('@/pages/shop/ShopPages');
const Store = lazy(() => import('@/pages/public/StorePage').then((m) => ({ default: m.StoreRoute })));

const typesM = () => import('@/pages/auth/AccountTypePages');
const Auth = {
  Login: pick(typesM, 'UserLogin'), DeliveryLogin: pick(typesM, 'DeliveryLogin'), ShopLogin: pick(typesM, 'ShopLogin'), AdminLogin: pick(typesM, 'AdminLogin'),
  Register: pick(typesM, 'UserRegister'), DeliveryRegister: pick(typesM, 'DeliveryRegister'), ShopRegister: pick(typesM, 'ShopRegister'),
  Join: pick(typesM, 'JoinPage'), Onboarding: pick(typesM, 'OnboardingPage'),
  Forgot: pick(authM, 'ForgotPasswordPage'), Change: pick(authM, 'ChangePasswordPage'),
};
const Recover = { Claim: pick(recoverM, 'ClaimEmailPage'), Start: pick(recoverM, 'RecoverStartPage'), Verify: pick(recoverM, 'RecoverVerifyPage'), Complete: pick(recoverM, 'RecoverCompletePage'), Cancel: pick(recoverM, 'RecoverCancelPage') };
const Jobs = { Board: pick(jobsM, 'JobsBoard'), Detail: pick(jobsM, 'JobDetail'), Mine: pick(jobsM, 'MyPosts'), New: pick(jobsM, 'NewPost') };
const Legal = { Terms: pick(legalM, 'TermsPage'), Privacy: pick(legalM, 'PrivacyPage'), Community: pick(legalM, 'CommunityPage'), Refunds: pick(legalM, 'RefundsPage') };
const Help = pick(() => import('@/pages/public/HelpPage'), 'HelpPage');
const NotFound = pick(() => import('@/pages/public/NotFoundPage'), 'NotFoundPage');
const How = pick(() => import('@/pages/public/HowItWorksPage'), 'HowItWorksPage');
const Credits = pick(() => import('@/pages/public/CreditsPage'), 'CreditsPage');
const User = { Home: pick(userM, 'UserDashboard'), Orders: pick(userM, 'UserOrders'), Sales: pick(userM, 'UserSales'), Profile: pick(userM, 'ProfilePage') };
const Sell = pick(() => import('@/pages/user/SellForm'), 'SellForm');
const EditListing = pick(() => import('@/pages/user/SellForm'), 'EditListing');
const MyListings = lazy(() => import('@/pages/user/MyListings').then((m) => ({ default: m.MyListingsPage })));
const Saved = { Wishlist: pick(savedM, 'WishlistPage'), Cart: pick(savedM, 'CartPage') };
const Contracts = { List: pick(contractM, 'ContractsPage'), One: pick(contractM, 'ContractPage') };
const Order = { One: pick(orderM, 'OrderDetailPage'), Return: pick(orderM, 'GatewayReturnPage') };
const MyReviews = pick(() => import('@/pages/user/MyReviews'), 'MyReviewsPage');
const MyProposals = pick(() => import('@/pages/user/MyProposals'), 'MyProposalsPage');
const Messages = pick(() => import('@/pages/user/MessagesPage'), 'MessagesPage');
const Notifications = pick(() => import('@/pages/user/NotificationSettingsPage'), 'NotificationSettingsPage');
const noticesM = () => import('@/pages/user/NotificationsPage');
const NoticeList = pick(noticesM, 'NotificationsPage');
const NoticeGone = pick(noticesM, 'NoticeGonePage');
const securityM = () => import('@/pages/user/SecurityPage');
const settingsM = () => import('@/pages/settings');
const Settings = {
  Layout: pick(settingsM, 'SettingsLayout'), Privacy: pick(settingsM, 'PrivacyPage'), Appearance: pick(settingsM, 'AppearancePage'),
  Security: pick(securityM, 'SecurityPage'), Sessions: pick(securityM, 'SessionsPage'),
};
const Wallet = pick(() => import('@/pages/user/WalletPage'), 'WalletPage');
const Admin = {
  Home: pick(adminM, 'AdminHome'), Kyc: pick(adminM, 'AdminKyc'), Applications: pick(adminM, 'AdminApplications'), Payments: pick(adminM, 'AdminPayments'),
  Payouts: pick(adminM, 'AdminPayouts'), Orders: pick(adminM, 'AdminOrders'), OrderDetail: pick(adminM, 'AdminOrderDetail'), Users: pick(adminM, 'AdminUsers'), Reports: pick(adminM, 'AdminReports'), Support: pick(adminM, 'AdminSupport'),
  Rules: pick(adminM, 'AdminRules'), Audit: pick(adminM, 'AdminAudit'), CreateAdmin: pick(adminM, 'AdminCreateAdmin'), Recovery: pick(adminM, 'AdminRecovery'), EmailClaims: pick(adminM, 'AdminEmailClaims'),
  Refunds: pick(adminM, 'AdminRefunds'), Reconciliation: pick(adminM, 'AdminReconciliation'), Contracts: pick(adminM, 'AdminContracts'),
};
const Delivery = { Home: pick(delivM, 'DeliveryHome'), Requests: pick(delivM, 'DeliveryRequests'), Jobs: pick(delivM, 'DeliveryJobs'), Earnings: pick(delivM, 'DeliveryEarnings'), Rules: pick(delivM, 'DeliveryRules'), Offers: pick(delivM, 'DeliveryOffers'), Job: pick(delivM, 'DeliveryJob'), Pending: pick(delivM, 'DeliveryPendingPayouts'), Paid: pick(delivM, 'DeliveryPaidPayouts'), History: pick(delivM, 'DeliveryHistory'), Availability: pick(delivM, 'DeliveryAvailability'), Profile: pick(delivM, 'DeliveryProfile'), Status: pick(delivM, 'DeliveryStatus'), Help: pick(delivM, 'DeliveryHelp') };
const Shop = { Home: pick(shopM, 'ShopHome'), Orders: pick(shopM, 'ShopOrders'), Incoming: pick(shopM, 'ShopIncoming'), Preparing: pick(shopM, 'ShopPreparing'), Ready: pick(shopM, 'ShopReady'), Delivery: pick(shopM, 'ShopDelivery'), History: pick(shopM, 'ShopHistory'), Sell: pick(shopM, 'ShopSell'), Listings: pick(shopM, 'ShopListings'), Stock: pick(shopM, 'ShopStock'), Low: pick(shopM, 'ShopLowStock'), StockHistory: pick(shopM, 'ShopStockHistory'), Import: pick(shopM, 'ShopImport'), Categories: pick(shopM, 'ShopCategories'), Sales: pick(shopM, 'ShopSales'), TopItems: pick(shopM, 'ShopTopItems'), Customers: pick(shopM, 'ShopCustomers'), Profile: pick(shopM, 'ShopProfile'), Status: pick(shopM, 'ShopStatus'), Help: pick(shopM, 'ShopHelp') };

// /dev/ui: development builds only. import.meta.env.DEV is false in production, so the route and its chunk are dropped.
const UiGallery = import.meta.env.DEV ? lazy(() => import('@/pages/dev/UiGallery')) : null;

/** The sign-in page of the console a path belongs to (a guest opening /delivery/... signs in as a courier). */
const loginFor = (path: string) => (['delivery', 'shop', 'admin'] as const).map((k) => (path.startsWith(`/${k}`) ? LOGIN_PATH[k] : null)).find(Boolean) ?? LOGIN_PATH.user;

function RequireAuth() {
  const { me, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="p-10"><Loading className="h-24" /></div>;
  if (!me) return <Navigate to={`${loginFor(loc.pathname)}?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (me.must_change_password && loc.pathname !== '/change-password') return <Navigate to="/change-password" replace />;
  return <Outlet />;
}

/**
 * Only these account types; anyone else goes to their own home. `ready`: a delivery / shop account whose NID or
 * approval is still pending goes to its onboarding screen instead of the console.
 */
function RequireType({ types, ready = false }: { types: AccountType[]; ready?: boolean }) {
  const me = useAuth((s) => s.me);
  if (!me) return null;
  if (!types.includes(me.account_type)) return <Navigate to={HOME[me.account_type]} replace />;
  if (ready && needsOnboarding(me)) return <Navigate to={`/${me.account_type}/onboarding`} replace />;
  return <Outlet />;
}

/** Old links (/app/kyc, the apply pages): the account's own place now. */
function OldAccountLink() {
  const me = useAuth((s) => s.me);
  if (!me) return null;
  return <Navigate to={me.account_type === 'delivery' || me.account_type === 'shop' ? `/${me.account_type}/onboarding` : HOME[me.account_type]} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<HomePage />} />
        <Route path="browse" element={<BrowsePage />} />
        <Route path="listing/:id" element={<ListingDetailPage />} />
        <Route path="store/:slug" element={<Store />} />
        <Route path="universities" element={<UniversitiesPage />} />
        <Route path="jobs" element={<Jobs.Board />} />
        <Route path="jobs/:id" element={<Jobs.Detail />} />
        <Route path="terms" element={<Legal.Terms />} />
        <Route path="privacy" element={<Legal.Privacy />} />
        <Route path="community" element={<Legal.Community />} />
        <Route path="refunds" element={<Legal.Refunds />} />
        <Route path="help" element={<Help />} />
        <Route path="how-it-works" element={<How />} />
        <Route path="credits" element={<Credits />} />
        <Route path="*" element={<NotFound />} />
        {UiGallery && <Route path="dev/ui" element={<UiGallery />} />}
      </Route>

      <Route element={<RequireAuth />}>
        <Route path="app" element={<SignedInLayout />}>
          {/* the student / teacher account's own pages */}
          <Route element={<RequireType types={['user']} />}>
            <Route index element={<User.Home />} />
            <Route path="orders" element={<User.Orders />} />
            <Route path="orders/:id/pay/:method" element={<Order.Return />} />
            <Route path="cart" element={<Saved.Cart />} />
            <Route path="wishlist" element={<Saved.Wishlist />} />
            <Route path="sell" element={<Sell />} />
            <Route path="sales" element={<User.Sales />} />
            <Route path="sales/:id" element={<Order.One />} />
            <Route path="reviews" element={<MyReviews />} />
            <Route path="proposals" element={<MyProposals />} />
            <Route path="listings" element={<MyListings />} />
            <Route path="listings/:id/edit" element={<EditListing />} />
            <Route path="posts" element={<Jobs.Mine />} />
            <Route path="posts/new" element={<Jobs.New />} />
            <Route path="contracts" element={<Contracts.List />} />
            <Route path="contracts/:id" element={<Contracts.One />} />
          </Route>
          {/* every account type: messages, its own settings, its order pages and wallet */}
          <Route path="orders/:id" element={<Order.One />} />
          <Route path="messages" element={<Messages />} />
          <Route path="notifications" element={<NoticeList />} />
          <Route path="notifications/gone" element={<NoticeGone />} />
          <Route path="settings" element={<Settings.Layout />}>
            <Route index element={<Navigate to="profile" replace />} />
            <Route path="profile" element={<User.Profile />} />
            <Route path="security" element={<Settings.Security />} />
            <Route path="sessions" element={<Settings.Sessions />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="privacy" element={<Settings.Privacy />} />
            <Route path="appearance" element={<Settings.Appearance />} />
          </Route>
          <Route path="profile" element={<SettingsMoved to="/app/settings/profile" />} />
          <Route path="wallet" element={<Wallet />} />
          <Route path="kyc" element={<OldAccountLink />} />
          <Route path="apply-delivery" element={<OldAccountLink />} />
          <Route path="apply-shop" element={<OldAccountLink />} />
        </Route>
      </Route>

      <Route element={<AuthLayout />}>
        <Route path="join" element={<Auth.Join />} />
        <Route path="login" element={<Auth.Login />} />
        <Route path="register" element={<Auth.Register />} />
        <Route path="delivery/login" element={<Auth.DeliveryLogin />} />
        <Route path="delivery/register" element={<Auth.DeliveryRegister />} />
        <Route path="shop/login" element={<Auth.ShopLogin />} />
        <Route path="shop/register" element={<Auth.ShopRegister />} />
        <Route path="admin/login" element={<Auth.AdminLogin />} />
        <Route path="forgot" element={<Auth.Forgot />} />
        <Route path="claim-email" element={<Recover.Claim />} />
        <Route path="recover" element={<Recover.Start />} />
        <Route path="recover/verify" element={<Recover.Verify />} />
        <Route path="recover/complete" element={<Recover.Complete />} />
        <Route path="recover/cancel" element={<Recover.Cancel />} />
        <Route element={<RequireAuth />}>
          <Route path="change-password" element={<Auth.Change />} />
          <Route element={<RequireType types={['delivery']} />}><Route path="delivery/onboarding" element={<Auth.Onboarding />} /></Route>
          <Route element={<RequireType types={['shop']} />}><Route path="shop/onboarding" element={<Auth.Onboarding />} /></Route>
        </Route>
      </Route>

      <Route element={<RequireAuth />}>
        <Route element={<RequireType types={['delivery']} ready />}>
          <Route path="delivery" element={<DeliveryLayout />}>
            <Route index element={<Delivery.Home />} />
            <Route path="requests" element={<Delivery.Requests />} />
            <Route path="offers" element={<Delivery.Offers />} />
            <Route path="jobs" element={<Delivery.Jobs />} />
            <Route path="jobs/:id" element={<Delivery.Job />} />
            <Route path="earnings" element={<Delivery.Earnings />} />
            <Route path="earnings/pending" element={<Delivery.Pending />} />
            <Route path="earnings/paid" element={<Delivery.Paid />} />
            <Route path="rules" element={<Delivery.Rules />} />
            <Route path="history" element={<Delivery.History />} />
            <Route path="availability" element={<Delivery.Availability />} />
            <Route path="profile" element={<Delivery.Profile />} />
            <Route path="status" element={<Delivery.Status />} />
            <Route path="help" element={<Delivery.Help />} />
          </Route>
        </Route>
        {/* not behind `ready`: a shop the admin stopped still finishes the orders it had accepted */}
        <Route element={<RequireType types={['shop']} />}>
          <Route path="shop" element={<ShopLayout />}>
            <Route path="orders/:id" element={<Order.One />} />
            <Route path="profile" element={<Shop.Profile />} />
            <Route path="status" element={<Shop.Status />} />
            <Route path="help" element={<Shop.Help />} />
          </Route>
        </Route>
        <Route element={<RequireType types={['shop']} ready />}>
          <Route path="shop" element={<ShopLayout />}>
            <Route index element={<Shop.Home />} />
            <Route path="orders" element={<Shop.Orders />} />
            <Route path="orders/incoming" element={<Shop.Incoming />} />
            <Route path="orders/preparing" element={<Shop.Preparing />} />
            <Route path="orders/ready" element={<Shop.Ready />} />
            <Route path="orders/delivery" element={<Shop.Delivery />} />
            <Route path="orders/history" element={<Shop.History />} />
            <Route path="listings" element={<Shop.Listings />} />
            <Route path="inventory" element={<Shop.Stock />} />
            <Route path="inventory/low" element={<Shop.Low />} />
            <Route path="inventory/:id" element={<Shop.StockHistory />} />
            <Route path="import" element={<Shop.Import />} />
            <Route path="categories" element={<Shop.Categories />} />
            <Route path="insights" element={<Shop.Sales />} />
            <Route path="insights/items" element={<Shop.TopItems />} />
            <Route path="insights/customers" element={<Shop.Customers />} />
            <Route path="listings/:id/edit" element={<EditListing />} />
            <Route path="sell" element={<Shop.Sell />} />
          </Route>
        </Route>
        <Route element={<RequireType types={['admin']} />}>
          <Route path="admin" element={<AdminLayout />}>
            <Route index element={<Admin.Home />} />
            <Route path="kyc" element={<Admin.Kyc />} />
            <Route path="recovery" element={<Admin.Recovery />} />
            <Route path="email-claims" element={<Admin.EmailClaims />} />
            <Route path="applications" element={<Admin.Applications />} />
            <Route path="payments" element={<Admin.Payments />} />
            <Route path="payouts" element={<Admin.Payouts />} />
            <Route path="refunds" element={<Admin.Refunds />} />
            <Route path="reconciliation" element={<Admin.Reconciliation />} />
            <Route path="orders" element={<Admin.Orders />} />
            <Route path="orders/:id" element={<Admin.OrderDetail />} />
            <Route path="users" element={<Admin.Users />} />
            <Route path="reports" element={<Admin.Reports />} />
            <Route path="support" element={<Admin.Support />} />
            <Route path="contracts" element={<Admin.Contracts />} />
            <Route path="rules" element={<Admin.Rules />} />
            <Route path="audit" element={<Admin.Audit />} />
            <Route path="admins" element={<Admin.CreateAdmin />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  );
}
