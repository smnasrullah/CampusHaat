import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import bn from './bn.json';
import { formatDate, formatDateTime, formatNumber, formatTaka, type Lang } from './format';

const saved = (() => {
  try {
    return localStorage.getItem('ch-lang');
  } catch {
    return null;
  }
})();
const initial: Lang = saved === 'en' ? 'en' : 'bn'; // Bangla first: this is a Bangladesh product

// Bangla ships with the app; English is fetched only by those who use it. scripts/check-i18n.mjs keeps the keys equal.
// (a flag, not hasResourceBundle: a screen may already have added its own words, see ./audit)
let english = false;
async function load(lang: Lang): Promise<void> {
  if (lang !== 'en' || english) return;
  i18n.addResourceBundle('en', 'translation', (await import('./en.json')).default, true, true);
  english = true;
}

i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = lng;
  document.title = i18n.t('app.documentTitle');
});
void i18n.use(initReactI18next).init({
  resources: { bn: { translation: bn } },
  partialBundledLanguages: true,
  lng: 'bn',
  fallbackLng: 'bn',
  interpolation: { escapeValue: false },
});

export async function setLanguage(lang: Lang): Promise<void> {
  try {
    await load(lang);
  } catch {
    return; // offline and never loaded: stay in the current language
  }
  await i18n.changeLanguage(lang);
  try {
    localStorage.setItem('ch-lang', lang);
  } catch {
    /* private mode */
  }
}

/** Resolves once the saved language is ready, so the first paint is already in it. */
export const i18nReady: Promise<void> = initial === 'en' ? setLanguage('en') : Promise.resolve();

export const currentLang = (): Lang => (i18n.language === 'en' ? 'en' : 'bn');

/** Bangla digits when the UI is in Bangla. */
export const num = (n: number | string, options?: Intl.NumberFormatOptions) => formatNumber(n, currentLang(), options);
/** A star rating: always one decimal. */
export const rating = (n: number | null | undefined) => num(n ?? 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const taka = (n: number | string) => formatTaka(n, currentLang());
export const dateFmt = (iso: string) => formatDateTime(iso, currentLang());
export const dayFmt = (iso: string) => formatDate(iso, currentLang());
export default i18n;
