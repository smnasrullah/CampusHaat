// @vitest-environment jsdom
/** Admin-only words arrive with the admin screens, before or after the reader's language is loaded. */
import i18n from 'i18next';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '.';

describe('audit action names loaded with the admin screens', () => {
  it('do not stop the rest of English from loading', async () => {
    await import('./audit');
    expect(i18n.t('auditAction.admin.kyc_queue_viewed')).toMatch(/[ঀ-৿]/);
    await setLanguage('en');
    expect(i18n.t('nav.home')).toBe('Home');
    expect(i18n.t('auditAction.admin.kyc_queue_viewed')).toBe('NID queue viewed');
  });
});
