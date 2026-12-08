import { Keyboard } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Modal } from '@/components/ui';
import { shortcutFor, SHORTCUT_PAGES, USER_SHORTCUT_PAGES } from '@/lib/shortcuts';

const KEY = 'ch-shortcuts';
const read = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
const labels: Record<string, string> = {
  '/admin': 'nav.dashboard', '/admin/kyc': 'nav.kyc', '/admin/payments': 'nav.payments', '/admin/orders': 'admin.orders', '/admin/applications': 'nav.applications', '/admin/recovery': 'nav.recovery',
  '/admin/payouts': 'nav.payouts', '/admin/refunds': 'nav.refunds', '/admin/reconciliation': 'nav.reconciliation', '/admin/users': 'nav.users', '/admin/reports': 'nav.reports',
  '/admin/contracts': 'nav.disputes', '/admin/rules': 'nav.rules', '/admin/audit': 'nav.audit', '/admin/admins': 'admin.createAdmin',
  '/app': 'nav.dashboard', '/app/orders': 'nav.myOrdersTracking', '/app/sales': 'nav.salesOrders', '/app/listings': 'nav.myListings', '/app/messages': 'nav.messages', '/app/notifications': 'nav.notifications', '/app/posts': 'nav.myPosts', '/browse': 'nav.browse',
};
const Key = ({ children }: { children: string }) => <kbd className="inline-grid min-w-7 place-items-center rounded border border-field-border bg-muted px-1.5 py-0.5 font-mono text-xs">{children}</kbd>;

/** g then a letter opens a page, / focuses the page's search, j starts row navigation, ? shows this list.
 *  Never while typing or with a dialog open, and it can be switched off (WCAG 2.1.4). Only admins get a button on the
 *  page: on a student's screen that corner belongs to the messenger. */
export default function Shortcuts({ type }: { type: 'user' | 'admin' }) {
  const pages = type === 'admin' ? SHORTCUT_PAGES : USER_SHORTCUT_PAGES;
  const { t } = useTranslation();
  const nav = useNavigate();
  const [help, setHelp] = useState(false);
  const [on, setOn] = useState(read);

  useEffect(() => {
    if (!on) return;
    let pendingG = 0;
    const handle = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || el.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]')) return;
      const action = shortcutFor(e.key, Date.now() - pendingG < 1500, pages);
      pendingG = action?.kind === 'prefix' ? Date.now() : 0;
      if (!action || action.kind === 'prefix') return;
      if (action.kind === 'help') setHelp(true);
      else if (action.kind === 'go') nav(action.to);
      else if (action.kind === 'search') {
        const box = document.querySelector<HTMLElement>('[data-shortcut=search]');
        if (!box) return;
        box.focus();
      } else {
        if (el.closest('[data-row]')) return; // the table handles movement once a row has focus
        const row = document.querySelector<HTMLElement>('[data-row]');
        if (!row) return;
        row.focus();
      }
      e.preventDefault();
    };
    addEventListener('keydown', handle);
    return () => removeEventListener('keydown', handle);
  }, [on, nav, pages]);

  const toggle = (v: boolean) => { setOn(v); try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch { /* private mode */ } };

  return (
    <>
      {type === 'admin' && <button type="button" className="btn btn-secondary btn-sm fixed bottom-4 right-4 z-30 max-lg:hidden" onClick={() => setHelp(true)} aria-haspopup="dialog"><Keyboard className="h-4 w-4" aria-hidden />{t('shortcuts.title')} <Key>?</Key></button>}
      <Modal open={help} onClose={() => setHelp(false)} title={t('shortcuts.title')} wide>
        <div className="space-y-4 text-sm">
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-5 w-5 accent-[hsl(var(--primary))]" checked={on} onChange={(e) => toggle(e.target.checked)} />{t('shortcuts.enable')}</label>
          <dl className="space-y-2">
            {([['/', 'shortcuts.search'], ['j', 'shortcuts.down'], ['k', 'shortcuts.up'], ['Enter', 'shortcuts.open'], ['Esc', 'shortcuts.close'], ['?', 'shortcuts.help']] as const).map(([k, label]) => (
              <div key={k} className="flex items-center gap-3"><dt className="w-16"><Key>{k}</Key></dt><dd>{t(label)}</dd></div>
            ))}
          </dl>
          <h3 className="font-semibold">{t('shortcuts.goTo')}</h3>
          <dl className="grid gap-2 sm:grid-cols-2">
            {Object.entries(pages).map(([k, to]) => (
              <div key={k} className="flex items-center gap-3"><dt className="flex w-16 gap-1"><Key>g</Key><Key>{k}</Key></dt><dd>{t(labels[to])}</dd></div>
            ))}
          </dl>
        </div>
      </Modal>
    </>
  );
}
