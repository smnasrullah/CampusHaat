import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatNumber, formatTaka } from './format';

describe('numbers', () => {
  it('uses Bangla digits and lakh grouping in Bangla', () => {
    expect(formatNumber(1234567, 'bn')).toBe('১২,৩৪,৫৬৭');
    expect(formatNumber('4.5', 'bn', { minimumFractionDigits: 1 })).toBe('৪.৫');
  });
  it('shows a dash instead of NaN', () => {
    expect(formatNumber('abc', 'en')).toBe('—');
    expect(formatTaka('', 'en')).toBe('৳0');
    expect(formatTaka('x', 'bn')).toBe('—');
  });
});

describe('taka', () => {
  it('drops .00 and keeps two digits otherwise', () => {
    expect(formatTaka('450.00', 'en')).toBe('৳450');
    expect(formatTaka('45.5', 'en')).toBe('৳45.50');
    expect(formatTaka(1450, 'bn')).toBe('৳১,৪৫০');
  });
  it('puts the minus sign before the symbol', () => expect(formatTaka(-5, 'en')).toBe('−৳5'));
});

describe('dates', () => {
  // 20:30 UTC is already the next day in Dhaka
  const iso = '2026-11-27T20:30:00Z';
  it('formats in Bangladesh time', () => {
    expect(formatDate(iso, 'en')).toBe('28 Nov 2026');
    expect(formatDateTime(iso, 'en')).toContain('02:30');
    expect(formatDate(iso, 'bn')).toContain('২৮');
  });
  it('survives a bad value', () => expect(formatDate('nope', 'en')).toBe('—'));
});
