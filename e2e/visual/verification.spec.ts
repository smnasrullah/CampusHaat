/**
 * The verification screens: the method chooser (sign-up step 2), the code entry (step 3, authenticator), the login
 * method picker and the security settings, at 390 px and 1280 px, in Bangla and English, light and dark (32 images).
 * Each screen is reached once; the language is then switched with the header's toggle and the viewport and colour
 * scheme are changed in place, so the state on screen stays the same. Anything that changes from run to run (the
 * TOTP secret, dates, sessions) is answered by the browser with fixed values. Run with `npm run visual:docker`.
 */
import type { Page } from '@playwright/test';
import { PASSWORD } from '../support/data.ts';
import { expect, test } from '../support/fixtures.ts';
import { tr, type Lang } from '../support/i18n.ts';

test.skip(!process.env.E2E_BROWSER_WS, 'screenshots are only comparable from the Playwright Linux image: npm run visual:docker');

const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const LANGS: Lang[] = ['bn', 'en'];
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

async function stub(page: Page, answers: Record<string, unknown>) {
  const all = { '/notifications': [], '/conversations/unread': { messages: 0 }, '/cart': [], ...answers };
  for (const [path, body] of Object.entries(all)) {
    await page.route((url) => url.pathname === `/api/v1${path}`, (route) => route.fulfill({ json: body }));
  }
}

/** The screen as it is now, in both languages, both sizes and both schemes. `ready` is a heading key on it. */
async function shoot(page: Page, name: string, ready: string, { fullPage = false } = {}) {
  for (const lang of LANGS) {
    await page.setViewportSize(SIZES.desktop);
    if ((await page.locator('html').getAttribute('lang')) !== lang) {
      await page.getByRole('button', { name: lang === 'en' ? 'EN' : 'বাংলা', exact: true }).first().click();
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await page.mouse.move(0, 0); // no hover highlight left on the toggle
    }
    for (const [size, viewport] of Object.entries(SIZES)) {
      for (const scheme of ['light', 'dark'] as const) {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        await expect(page.getByRole('heading', { name: tr(lang, ready), exact: true })).toBeVisible();
        await expect(page.locator('.skeleton')).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        await expect.soft(page).toHaveScreenshot(`verify-${name}-${size}-${lang}-${scheme}.png`, { fullPage, mask: [page.locator('footer'), page.locator('aside p.truncate')] });
      }
    }
  }
}

const field = (page: Page, key: string) => page.getByLabel(tr('bn', key), { exact: true });

test('sign-up: method chooser and code entry', async ({ actors }) => {
  const { page, api } = await actors.guest({ lang: null });
  await stub(page, { '/auth/register/method': { totp_secret: SECRET, totp_uri: `otpauth://totp/CampusHaat:visual%40example.com?secret=${SECRET}&issuer=CampusHaat` } });
  const institution = (await api.firstInstitution()).name_en;
  await page.goto('/register');
  await field(page, 'auth.fullName').fill('Visual Student');
  await field(page, 'auth.email').fill('visual@example.com');
  await field(page, 'auth.phone').fill('01700000000');
  await field(page, 'auth.password').fill(PASSWORD);
  await field(page, 'auth.university').fill(institution);
  await page.locator('div[role=option]').first().click(); // the picker's list (the profession <select> has options too)
  await page.getByRole('checkbox', { name: tr('bn', 'auth.terms') }).check();
  // the details are only kept as a pending sign-up; nothing is sent and the method step makes no account
  await page.getByRole('button', { name: tr('bn', 'auth.createAccount'), exact: true }).click();
  await shoot(page, 'chooser', 'verify.chooseMethod');

  await page.getByRole('button', { name: tr('en', 'auth.continue'), exact: true }).click();
  // three of six digits typed
  await page.getByRole('group', { name: tr('en', 'auth.totpEnter'), exact: true }).getByRole('textbox').first().fill('123');
  await page.locator('h1').click(); // no focus ring on the boxes
  await shoot(page, 'code', 'auth.totpTitle');
});

test('login: method picker', async ({ actors }) => {
  const { page } = await actors.guest({ lang: null });
  await stub(page, {
    '/auth/methods': { methods: [{ key: 'totp', enabled: true }, { key: 'email_otp', enabled: true }] },
    '/auth/login': { next: 'verify', mfa_token: 'visual', methods: [{ key: 'totp', last_used_at: null }, { key: 'email_otp', last_used_at: null }], default_method: 'totp' },
  });
  await page.goto('/login');
  await field(page, 'auth.identifier').fill('visual@example.com');
  await field(page, 'auth.password').fill(PASSWORD);
  await page.locator('form').getByRole('button', { name: tr('bn', 'nav.login'), exact: true }).click();
  await page.locator('h1').click();
  await shoot(page, 'login', 'auth.verifyLoginTitle');
});

test('security settings', async ({ actors }) => {
  const user = await actors.verified('Visual', { lang: null, fullName: 'Visual Student' });
  await stub(user.page, {
    '/auth/methods': { methods: [{ key: 'totp', enabled: true }, { key: 'email_otp', enabled: true }] },
    '/me/verification': {
      methods: [
        { key: 'totp', enabled: true, enrolled: true, enrolled_at: '2026-11-02T04:00:00Z', last_used_at: '2026-11-28T09:30:00Z' },
        { key: 'email_otp', enabled: true, enrolled: false, enrolled_at: null, last_used_at: null },
      ],
      email_verified: false, verified_via: 'totp', backup_codes_left: 7,
    },
    '/me/sessions': [{ id: '00000000-0000-4000-8000-000000000001', device: 'Chrome on Linux', ip: '127.0.0.1', created_at: '2026-11-02T04:00:00Z', last_seen_at: '2026-11-28T09:30:00Z', current: true }],
  });
  await user.page.goto('/app/settings/sessions');
  await shoot(user.page, 'security', 'security.title', { fullPage: true });
});
