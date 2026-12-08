/** The top bar's Messages icon with its unread count. The panel (QuickMessenger: list, search, a whole chat) is its
 *  own chunk, fetched the first time it opens, so the first load stays small. */
import { MessageSquare } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CountBadge } from '@/components/CountBadge';
import { Loading, Modal, Popover } from '@/components/ui';
import { num } from '@/i18n';
import { useUnreadCounts } from '@/lib/realtime';
import { useIsWide } from '@/lib/useIsWide';

const QuickMessenger = lazy(() => import('./QuickMessenger'));
const Panel = ({ onLeave, titled }: { onLeave: () => void; titled?: boolean }) => <Suspense fallback={<div className="p-3"><Loading rows={4} className="h-14" /></div>}><QuickMessenger onLeave={onLeave} titled={titled} /></Suspense>;

function Icon({ unread, ...rest }: { unread: number; ref?: React.Ref<HTMLButtonElement> } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { t } = useTranslation();
  return (
    <button type="button" className="icon-btn" aria-haspopup="dialog" {...rest}>
      <span className="sr-only">{unread > 0 ? `${t('nav.messages')} (${num(unread)})` : t('nav.messages')}</span>
      <MessageSquare className="h-[18px] w-[18px]" aria-hidden />
      <CountBadge n={unread} size="sm" label="" className="absolute right-0.5 top-0.5" />
    </button>
  );
}

export function MessagesButton({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { messages } = useUnreadCounts();
  const wide = useIsWide('(min-width: 640px)');
  const [open, setOpen] = useState(false);
  if (wide) {
    return (
      <span className={className}>
        <Popover label={t('nav.messages')} trigger={<Icon unread={messages} />}
          className="anim-pop z-[70] w-[26rem] max-w-[calc(100vw-1rem)] overflow-hidden rounded-ui-lg border border-border bg-card text-fg shadow-e3">
          {(close) => <Panel onLeave={close} />}
        </Popover>
      </span>
    );
  }
  return (
    <span className={className}>
      <Icon unread={messages} onClick={() => setOpen(true)} />
      <Modal variant="sheet" open={open} onClose={() => setOpen(false)} title={t('nav.messages')}>
        {open && <Panel titled onLeave={() => setOpen(false)} />}
      </Modal>
    </span>
  );
}
