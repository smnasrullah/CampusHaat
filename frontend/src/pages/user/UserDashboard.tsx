import { Briefcase, CheckCircle2, CreditCard, Inbox, MessageSquare, Package, PlusCircle, ShoppingBag, Store, TrendingUp, Truck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Chart } from '@/components/dash/Chart';
import { ChartCard } from '@/components/dash/ChartCard';
import { KpiCard } from '@/components/dash/KpiCard';
import { Badge, EmptyState, LinkButton, OrderStatusBadge, PageHeader, QueryState, Stepper } from '@/components/ui';
import { dateFmt, num, taka } from '@/i18n';
import { monthLabel } from '@/lib/chartFormat';
import { useUserDashboard, type UserDashboard } from '@/lib/dashboards';
import { ORDER_STEPS, orderStep } from '@/lib/orderProgress';
import { useUnreadMessages } from '@/lib/realtime';
import { useAuth } from '@/store/auth';

/** The few things that need this person next, from their real orders and chats. */
function NextUp({ d, unread }: { d: UserDashboard; unread: number }) {
  const { t } = useTranslation();
  const c = d.counts;
  const todo = [
    { n: c.to_accept, icon: Store, to: '/app/orders', text: t('dash.user.nextAccept', { n: num(c.to_accept) }) },
    { n: c.to_pay, icon: CreditCard, to: '/app/orders', text: t('dash.user.nextPay', { n: num(c.to_pay) }) },
    { n: c.to_choose_courier, icon: Truck, to: '/app/orders', text: t('dash.user.nextChoose', { n: num(c.to_choose_courier) }) },
    { n: c.proposals_waiting, icon: Briefcase, to: '/app/posts', text: t('dash.user.nextProposals', { n: num(c.proposals_waiting) }) },
    { n: c.listings_attention, icon: ShoppingBag, to: '/app/listings?attention=1', text: t('dash.user.nextListings', { n: num(c.listings_attention) }) },
    { n: unread, icon: MessageSquare, to: '/app/messages', text: t('dash.user.nextMessages', { n: num(unread) }) },
  ].filter((x) => x.n > 0);
  return (
    <section aria-labelledby="next-h" className="card p-4">
      <h2 id="next-h" className="mb-3 text-base font-semibold">{t('dash.user.next')}</h2>
      {todo.length ? (
        <ul className="space-y-2">
          {todo.map((x) => (
            <li key={x.text}><Link to={x.to} className="flex min-h-12 items-center gap-3 rounded-ui-md bg-primary-soft px-3 text-sm font-medium text-fg hover:bg-muted"><x.icon className="h-5 w-5 shrink-0 text-primary" aria-hidden />{x.text}</Link></li>
          ))}
        </ul>
      ) : (
        <div className="flex items-start gap-3 text-sm"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden /><div><p className="font-medium">{t('dash.user.nothing')}</p><p className="text-muted-fg">{t('dash.user.nothingHint')}</p><LinkButton to="/browse" variant="secondary" size="sm" className="mt-3">{t('nav.browse')}</LinkButton></div></div>
      )}
    </section>
  );
}

function Overview({ d }: { d: UserDashboard }) {
  const { t } = useTranslation();
  const unread = useUnreadMessages();
  const c = d.counts;
  const months = d.money_by_month.map((m) => ({ month: m.month, bought: Number(m.bought), sold: Number(m.sold) }));
  const boughtTotal = months.reduce((s, m) => s + m.bought, 0), soldTotal = months.reduce((s, m) => s + m.sold, 0);
  return (
    <div className="space-y-4">
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <li><KpiCard className="h-full" icon={Package} label={t('dash.user.kpiActive')} value={c.active_orders} to="/app/orders" /></li>
        <li><KpiCard className="h-full" icon={ShoppingBag} label={t('dash.user.kpiSelling')} value={c.listings_active} to="/app/listings" /></li>
        <li><KpiCard className="h-full" icon={Briefcase} label={t('dash.user.kpiJobs')} value={c.posts_open} hint={c.contracts_active ? t('dash.user.contracts', { n: num(c.contracts_active) }) : undefined} to="/app/posts" /></li>
        <li><KpiCard className="h-full" icon={MessageSquare} label={t('dash.user.kpiMessages')} value={unread} tone={unread ? 'warn' : 'default'} to="/app/messages" /></li>
      </ul>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ChartCard title={t('dash.user.money')} sub={t('dash.user.moneySub')} empty={boughtTotal + soldTotal === 0} emptyIcon={TrendingUp} emptyTitle={t('dash.user.moneyEmpty')} emptyHint={t('dash.user.moneyEmptyHint')}>
          <Chart kind="bar" data={months} xKey="month" xFormat={monthLabel} format={taka} height={220}
            series={[{ key: 'bought', label: t('dash.user.bought'), tone: 'info' }, { key: 'sold', label: t('dash.user.sold'), tone: 'primary' }]}
            summary={t('dash.user.moneySummary', { bought: taka(boughtTotal), sold: taka(soldTotal) })} />
        </ChartCard>
        <NextUp d={d} unread={unread} />
      </div>
      <section aria-labelledby="active-h" className="card p-4">
        <div className="mb-3 flex items-center justify-between gap-2"><h2 id="active-h" className="text-base font-semibold">{t('dash.user.active')}</h2><Link to="/app/orders" className="text-sm font-medium text-primary underline-offset-4 hover:underline">{t('dash.viewAll')}</Link></div>
        {d.active_orders.length ? (
          <ul className="divide-y divide-border">
            {d.active_orders.map((o) => (
              <li key={o.id} className="space-y-3 py-3 first:pt-0 last:pb-0">
                <Link to={`/app/orders/${o.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md">
                  <span className="min-w-0"><span className="font-mono text-xs text-muted-fg">{o.order_no}</span><span className="block text-sm font-semibold">{t(o.as === 'buyer' ? 'dash.user.buying' : 'dash.user.selling')} · {taka(o.items_total)}</span></span>
                  <OrderStatusBadge status={o.status} />
                </Link>
                <Stepper steps={ORDER_STEPS.map((s) => t(`dash.user.step.${s}`))} current={orderStep(o.status)} />
              </li>
            ))}
          </ul>
        ) : <EmptyState icon={<Package className="h-7 w-7" />} title={t('dash.user.activeEmpty')} hint={t('dash.user.activeEmptyHint')} action={<LinkButton to="/browse">{t('nav.browse')}</LinkButton>} />}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="selling-h" className="card p-4">
          <div className="mb-3 flex items-center justify-between gap-2"><h2 id="selling-h" className="text-base font-semibold">{t('dash.user.sellingNow')}</h2><Link to="/app/listings" className="text-sm font-medium text-primary underline-offset-4 hover:underline">{t('dash.viewAll')}</Link></div>
          {d.selling.length ? (
            <ul className="divide-y divide-border">
              {d.selling.map((x) => (
                <li key={x.id}><Link to={`/listing/${x.id}`} className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm"><span className="min-w-0"><span className="block truncate font-medium">{x.title}</span><span className="text-xs text-muted-fg">{t('mine.stock', { n: num(x.quantity) })} · {t('mine.views', { count: x.views, n: num(x.views) })}</span></span><span className="shrink-0 font-bold text-primary">{taka(x.price)}</span></Link></li>
              ))}
            </ul>
          ) : <EmptyState icon={<ShoppingBag className="h-7 w-7" />} title={t('dash.user.sellingEmpty')} action={<LinkButton to="/app/sell">{t('nav.sellItem')}</LinkButton>} />}
        </section>
        <section aria-labelledby="jobs-h" className="card p-4">
          <div className="mb-3 flex items-center justify-between gap-2"><h2 id="jobs-h" className="text-base font-semibold">{t('dash.user.hiringNow')}</h2><Link to="/app/posts" className="text-sm font-medium text-primary underline-offset-4 hover:underline">{t('dash.viewAll')}</Link></div>
          {d.jobs.length ? (
            <ul className="divide-y divide-border">
              {d.jobs.map((x) => (
                <li key={x.id}><Link to={`/jobs/${x.id}`} className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm"><span className="min-w-0"><span className="block truncate font-medium">{x.title}</span><span className="text-xs text-muted-fg">{t('jobs.proposalCount', { n: num(x.proposals) })}</span></span>{x.new_proposals > 0 && <Badge tone="warn">{t('jobs.newProposals', { n: num(x.new_proposals) })}</Badge>}</Link></li>
              ))}
            </ul>
          ) : <EmptyState icon={<Briefcase className="h-7 w-7" />} title={t('dash.user.hiringEmpty')} action={<LinkButton to="/app/posts/new">{t('dash.user.postJob')}</LinkButton>} />}
        </section>
      </div>
      <section aria-labelledby="recent-h" className="card p-4">
        <h2 id="recent-h" className="mb-3 text-base font-semibold">{t('dash.user.recent')}</h2>
        {d.recent.length ? (
          <ol className="space-y-2">
            {d.recent.map((e, i) => <li key={`${e.order_id}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-sm"><Link to={`/app/orders/${e.order_id}`} className="min-w-0 truncate"><span className="font-mono text-xs text-muted-fg">{e.order_no}</span> · {t(`order.status.${e.status}`, { defaultValue: e.status })}</Link><time dateTime={e.at} className="text-xs text-muted-fg">{dateFmt(e.at)}</time></li>)}
          </ol>
        ) : <EmptyState icon={<Inbox className="h-7 w-7" />} title={t('dash.user.recentEmpty')} />}
      </section>
    </div>
  );
}

export function UserDashboard() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me)!;
  const query = useUserDashboard();
  return (
    <div>
      <PageHeader title={t('user.hello', { name: me.full_name.split(' ')[0] })} sub={t('role.user')}
        actions={<><LinkButton to="/app/sell"><PlusCircle className="h-4 w-4" aria-hidden />{t('nav.sell')}</LinkButton><LinkButton to="/app/posts/new" variant="secondary"><Briefcase className="h-4 w-4" aria-hidden />{t('dash.user.postJob')}</LinkButton></>} />
      <QueryState query={query} loading={<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <KpiCard key={i} label="" loading />)}</div>}>{(d) => <Overview d={d} />}</QueryState>
    </div>
  );
}
