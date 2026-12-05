/**
 * Where the stack under test is.
 *
 * Default: Playwright starts its own API (scripts/api-server.mjs) and web server (scripts/web-server.mjs) against a
 * THROWAWAY PostgreSQL given by E2E_DATABASE_URL. With E2E_BASE_URL the specs drive an already running stack
 * (docker compose in the nightly job); then E2E_OUTBOX and E2E_ADMIN_CMD say how to reach its mail and bootstrap.
 *
 * The `email-otp` project needs a second API with Gmail codes switched on (VERIFICATION_METHODS=totp,email_otp) and a
 * web server in front of it, on their own ports, against the same database and outbox. With E2E_BASE_URL it runs only
 * when E2E_EMAIL_BASE_URL names such a stack.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const E2E_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(E2E_DIR, '..');
export const STATE_DIR = path.join(E2E_DIR, '.state');

export const API_PORT = Number(process.env.E2E_API_PORT ?? 8100);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 4173);
export const EXTERNAL = !!process.env.E2E_BASE_URL;
export const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${WEB_PORT}`;
export const EMAIL_API_PORT = Number(process.env.E2E_EMAIL_API_PORT ?? API_PORT + 1);
export const EMAIL_WEB_PORT = Number(process.env.E2E_EMAIL_WEB_PORT ?? WEB_PORT + 1);
export const EMAIL_BASE_URL = process.env.E2E_EMAIL_BASE_URL ?? (EXTERNAL ? undefined : `http://localhost:${EMAIL_WEB_PORT}`);
export const OUTBOX = process.env.E2E_OUTBOX ? path.resolve(E2E_DIR, process.env.E2E_OUTBOX) : path.join(STATE_DIR, 'storage', 'dev-outbox');
