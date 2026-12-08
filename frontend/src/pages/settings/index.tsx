/** Settings: one page, a tab per part. Each tab is the part's own page, its header one level under "Settings". */
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet } from 'react-router-dom';
import { NestedPage, PageHeader } from '@/components/ui';
import { BlockedPeople, ChatPrivacy } from '@/features/messenger/ChatSettings';
import { setLanguage } from '@/i18n';
import type { Lang } from '@/i18n/format';
import { useAuth } from '@/store/auth';
import { useTheme, type Mode } from '@/theme/ThemeProvider';
import { LeaveAccount } from './LeaveAccount';
import { SETTINGS_TABS, settingsPath } from './tabs';

export function SettingsLayout() {
  const { t } = useTranslation();
  return (
    <div>
      <PageHeader title={t('settings.title')} />
      <nav aria-label={t('settings.sections')} className="-mx-4 mb-6 overflow-x-auto border-b border-border px-4">
        <ul className="flex min-w-max gap-1">
          {SETTINGS_TABS.map(({ slug, label, icon: Icon }) => (
            <li key={slug}>
              <NavLink
                to={settingsPath(slug)}
                className={({ isActive }) => clsx('-mb-px flex min-h-11 items-center gap-2 border-b-2 px-3 text-sm font-medium', isActive ? 'border-primary text-fg' : 'border-transparent text-muted-fg hover:text-fg')}
              >
                <Icon className="h-4 w-4" aria-hidden />{t(label)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <NestedPage.Provider value={true}><Outlet /></NestedPage.Provider>
    </div>
  );
}

export function PrivacyPage() {
  const { t } = useTranslation();
  const me = useAuth((s) => s.me);
  return (
    <div className="max-w-2xl space-y-8">
      <PageHeader title={t('settings.tab.privacy')} sub={t('settings.privacySub')} />
      <ChatPrivacy />
      <BlockedPeople />
      {me?.account_type === 'user' && <LeaveAccount />}
    </div>
  );
}

function Choice<T extends string>({ legend, value, options, onChange, name }: { legend: string; name: string; value: T; options: { value: T; label: string; lang?: string }[]; onChange: (v: T) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} lang={o.lang} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-ui-sm border border-border px-3 has-[:checked]:border-primary has-[:checked]:bg-primary/10">
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function AppearancePage() {
  const { t, i18n } = useTranslation();
  const { mode, setMode } = useTheme();
  const lang: Lang = i18n.language === 'en' ? 'en' : 'bn';
  return (
    <div className="max-w-2xl space-y-8">
      <PageHeader title={t('settings.tab.appearance')} sub={t('settings.appearanceSub')} />
      <Choice<Lang> legend={t('common.language')} name="lang" value={lang} onChange={(l) => void setLanguage(l)}
        options={[{ value: 'bn', label: 'বাংলা', lang: 'bn' }, { value: 'en', label: 'English', lang: 'en' }]} />
      <Choice<Mode> legend={t('common.theme')} name="theme" value={mode} onChange={setMode}
        options={(['light', 'dark', 'system'] as const).map((m) => ({ value: m, label: t(`common.${m}`) }))} />
    </div>
  );
}
