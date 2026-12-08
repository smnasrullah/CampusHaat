/** The tabs of Settings (/app/settings/<slug>), for every account type. navConfig lists them too. */
import { BellRing, Lock, MonitorSmartphone, Palette, ShieldCheck, UserCog, type LucideIcon } from 'lucide-react';

export interface SettingsTab { slug: string; label: string; icon: LucideIcon }
export const SETTINGS_TABS: readonly SettingsTab[] = [
  { slug: 'profile', label: 'settings.tab.profile', icon: UserCog },
  { slug: 'security', label: 'settings.tab.security', icon: ShieldCheck },
  { slug: 'sessions', label: 'settings.tab.sessions', icon: MonitorSmartphone },
  { slug: 'notifications', label: 'settings.tab.notifications', icon: BellRing },
  { slug: 'privacy', label: 'settings.tab.privacy', icon: Lock },
  { slug: 'appearance', label: 'settings.tab.appearance', icon: Palette },
];
export const settingsPath = (slug: string): string => `/app/settings/${slug}`;
