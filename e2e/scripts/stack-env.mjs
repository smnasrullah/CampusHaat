// The environment of the API under test. Every setting that could reach the outside world is overridden, so a
// developer's .env can never make a test send real mail or SMS, or touch their database or bucket.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const e2eDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const backendDir = path.resolve(e2eDir, '..', 'backend');

export function python() {
  if (process.env.E2E_PYTHON) return process.env.E2E_PYTHON;
  const venv = path.join(backendDir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  return existsSync(venv) ? venv : 'python';
}

export function databaseUrl() {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error('E2E_DATABASE_URL is not set. Point it at a THROWAWAY PostgreSQL database whose name ends in "_e2e" (make e2e does this).');
  // the specs create accounts and orders: refuse anything that is not clearly a test database
  if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('E2E_DATABASE_URL: the database name must end in "_e2e"');
  return url;
}

export function apiEnv() {
  const web = `http://localhost:${process.env.E2E_WEB_PORT ?? '4173'}`;
  return {
    ...process.env,
    ENV: 'development',
    DATABASE_URL: databaseUrl(),
    REDIS_URL: process.env.E2E_REDIS_URL ?? '',
    STORAGE_DIR: path.join(e2eDir, '.state', 'storage'),
    STORAGE_BACKEND: 'local',
    SECRET_KEY: 'e2e-secret-key-e2e-secret-key-e2e-secret',
    HMAC_KEY: 'e2e-hmac-key',
    ENCRYPTION_KEY: '',
    ENCRYPTION_KEYS: '',
    EMAIL_BACKEND: 'console',
    SMS_BACKEND: 'console',
    CAPTCHA_BACKEND: 'disabled',
    PUSH_BACKEND: 'disabled',
    PAYMENT_MODE_BKASH: 'manual',
    PAYMENT_MODE_NAGAD: 'manual',
    ADMIN_PAYMENT_NUMBERS: '{"bkash":"01700000000","nagad":"01800000000"}',
    ADMIN_PASSWORD: '',
    // one test machine signs up many people
    RATE_LIMIT_ENABLED: 'false',
    SMS_PER_IP_PER_HOUR: '100000',
    SMS_DAILY_CAP: '100000',
    COOKIE_SECURE: 'false',
    TRUSTED_PROXIES: '[]',
    FRONTEND_BASE_URL: web,
    CORS_ORIGINS: JSON.stringify([web]),
    ESCROW_ENABLED: 'true',
    PAYOUT_MINIMUM: '100',
    DELIVERY_COMMISSION_PERCENT: '0',
  };
}
