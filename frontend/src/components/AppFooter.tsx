import { clsx } from 'clsx';
import { Flag, Heart, Images, MessageSquareText } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ThemeToggle } from '@/components/shared';
import { usePublicConfig } from '@/lib/publicConfig';
import { useAuth } from '@/store/auth';

const ReportToAdminDialog = lazy(() => import('./ReportToAdminDialog').then((m) => ({ default: m.ReportToAdminDialog })));

/** The makers' names are written as they are in every language. */
export const CREDIT_NAMES = 'S. M. Nasrullah Hamim, Mst Tamanna Akter Hira';

/**
 * The bottom of every screen: the feedback form as words (never the address), "Report to admin", and the credit.
 * `compact` is for the consoles; `clearBar` keeps it above the fixed bottom bar of the phone layouts.
 * `nested`: it sits inside a footer that is already the page's landmark (the public footer), so it is a plain block.
 * Admins do not get the report button: they answer reports from the Inbox.
 * `theme`: the theme menu, on phones only (the signed-in header shows its own from `sm` up).
 */
export function AppFooter({ compact = false, clearBar = false, nested = false, theme = false, className }: { compact?: boolean; clearBar?: boolean; nested?: boolean; theme?: boolean; className?: string }) {
  const { t } = useTranslation();
  const isAdmin = useAuth((s) => s.me?.account_type === 'admin');
  const form = usePublicConfig().data?.feedback_form_url;
  const [open, setOpen] = useState(false);
  const Box = nested ? 'div' : 'footer';
  const item = 'inline-flex min-h-9 items-center gap-1.5 rounded-ui-md px-2 font-medium';
  return (
    <Box {...(nested ? {} : { 'aria-label': t('footer.label') })} className={clsx('border-t border-border text-xs text-muted-fg', compact ? 'py-2' : 'py-4', clearBar && 'pb-tabbar', className)}>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-5 gap-y-1 px-4 sm:justify-between">
        <div className="flex flex-wrap items-center justify-center gap-x-3">
          {form && <a href={form} target="_blank" rel="noopener noreferrer" className={clsx(item, 'text-fg underline-offset-2 hover:underline')}><MessageSquareText className="h-3.5 w-3.5" aria-hidden />{t('footer.feedback')}</a>}
          <Link to="/credits" className={clsx(item, 'text-fg underline-offset-2 hover:underline')}><Images className="h-3.5 w-3.5" aria-hidden />{t('footer.credits')}</Link>
          {!isAdmin && (
            <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={clsx(item, 'text-fg hover:bg-muted')}>
              <Flag className="h-3.5 w-3.5" aria-hidden />{t('footer.report')}
            </button>
          )}
          {theme && <span className="inline-flex sm:hidden"><ThemeToggle /></span>}
        </div>
        <p className="inline-flex items-center gap-1.5 text-center">
          <Heart className="heart-beat h-3.5 w-3.5 shrink-0 fill-current text-danger" aria-hidden />
          <span>{t('footer.madeBy', { names: CREDIT_NAMES })}</span>
        </p>
      </div>
      {open && <Suspense fallback={null}><ReportToAdminDialog open onClose={() => setOpen(false)} /></Suspense>}
    </Box>
  );
}
