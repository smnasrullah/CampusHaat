/** The sign-up rules, checked in the browser before anything is sent. The server checks them again (core/security.py,
 *  schemas/api.py); these must never be stricter than it is. */

/** Bangla digits (U+09E6-09EF, what a Bangla keyboard types) count as 0-9. */
export const asciiDigits = (s: string): string => s.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));

export const isEmail = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/** 01[3-9]XXXXXXXX, also written with +880 or 880, with spaces, dashes or brackets. */
export const isBdPhone = (v: string): boolean => /^(?:\+?880|0)?1[3-9]\d{8}$/.test(asciiDigits(v).replace(/[\s\-()]/g, ''));

export type PasswordRule = 'length' | 'upper' | 'lower' | 'digit';
export function passwordRules(pw: string): { key: PasswordRule; ok: boolean }[] {
  const n = [...pw].length;
  return [
    { key: 'length', ok: n >= 10 && n <= 128 },
    { key: 'upper', ok: /[A-Z]/.test(pw) },
    { key: 'lower', ok: /[a-z]/.test(pw) },
    { key: 'digit', ok: /\p{Nd}/u.test(pw) },
  ];
}
export const isStrongPassword = (pw: string): boolean => passwordRules(pw).every((r) => r.ok);
