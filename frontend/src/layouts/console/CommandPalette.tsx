/** Ctrl / ⌘ K: jump to any page or do a common task, by typing. Loaded on first use (it brings the `cmdk` library). */
import { Command } from 'cmdk';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Modal } from '@/components/ui';
import { flat, type NavGroup, type QuickAction } from '../app/navConfig';

export default function CommandPalette({ open, onClose, groups, actions }: { open: boolean; onClose: () => void; groups: NavGroup[]; actions: QuickAction[] }) {
  const { t } = useTranslation();
  const go = useNavigate();
  const pick = (to: string) => () => { onClose(); go(to); };
  const row = 'flex min-h-11 cursor-pointer items-center gap-3 rounded-ui-sm px-3 text-sm aria-selected:bg-primary aria-selected:text-primary-fg';
  const heading = '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted-fg';
  return (
    <Modal open={open} onClose={onClose} title={t('palette.title')}>
      <Command label={t('palette.title')} loop className={heading}>
        <div className="flex items-center gap-2 rounded-ui-md border border-field-border px-3">
          <Search className="h-4 w-4 shrink-0 text-muted-fg" aria-hidden />
          <Command.Input autoFocus placeholder={t('palette.placeholder')} aria-label={t('palette.placeholder')} className="h-11 w-full bg-transparent text-sm outline-none" />
        </div>
        <Command.List className="mt-2 max-h-[50vh] overflow-y-auto">
          <Command.Empty className="px-3 py-6 text-center text-sm text-muted-fg">{t('palette.none')}</Command.Empty>
          {actions.length > 0 && (
            <Command.Group heading={t('palette.do')}>
              {actions.map((a) => <Command.Item key={a.to + a.label} value={`do ${t(a.label)}`} onSelect={pick(a.to)} className={row}><a.icon className="h-4 w-4" aria-hidden />{t(a.label)}</Command.Item>)}
            </Command.Group>
          )}
          <Command.Group heading={t('palette.go')}>
            {flat(groups).filter((i) => !i.kind).map((i) => <Command.Item key={i.to} value={`go ${t(i.label)}`} onSelect={pick(i.to)} className={row}><i.icon className="h-4 w-4" aria-hidden />{t(i.label)}</Command.Item>)}
          </Command.Group>
        </Command.List>
        <p className="mt-2 border-t border-border pt-2 text-xs text-muted-fg">{t('palette.hint')}</p>
      </Command>
    </Modal>
  );
}
