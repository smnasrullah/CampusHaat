// The whole flow against a fresh docker compose stack (the images as they ship: nginx, API workers, Redis,
// notifier, scheduler, PostgreSQL). Everything, volumes included, is removed afterwards.
//   node scripts/stack.mjs [playwright arguments]      E2E_KEEP_STACK=1 leaves it running to look at
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { e2eDir } from './stack-env.mjs';

// `docker compose build` refuses a Windows working directory with a lower-case drive letter
const dir = e2eDir.replace(/^[a-z]:/, (d) => d.toUpperCase());
const compose = 'docker compose -p campushaat-e2e -f ../docker-compose.yml -f ../docker-compose.e2e.yml';
const url = 'http://localhost:8088';
const outbox = path.join(dir, '.state', 'compose-outbox');
const env = {
  ...process.env,
  POSTGRES_PASSWORD: 'e2e-throwaway',
  E2E_BASE_URL: url,
  E2E_OUTBOX: outbox,
  E2E_ADMIN_CMD: `${compose} exec -T -e ADMIN_EMAIL -e ADMIN_PHONE -e ADMIN_NAME -e ADMIN_PASSWORD api python -m app.scripts.create_admin`,
};
const sh = (command) => spawnSync(command, { cwd: dir, env, stdio: 'inherit', shell: true }).status ?? 1;

async function healthy(deadline) {
  while (Date.now() < deadline) {
    const r = await fetch(`${url}/api/v1/auth/config`).catch(() => null);
    if (r?.ok) return true;
    await new Promise((done) => setTimeout(done, 2000));
  }
  return false;
}

rmSync(outbox, { recursive: true, force: true });
mkdirSync(outbox, { recursive: true });
chmodSync(outbox, 0o777); // the API runs as an unprivileged user inside its container

let status = sh(`${compose} down -v --remove-orphans`);
try {
  status ||= sh(`${compose} up -d --build`);
  if (!status && !(await healthy(Date.now() + 240_000))) {
    console.error('the stack did not become healthy');
    status = 1;
  }
  status ||= sh(`npx playwright test --project=flows ${process.argv.slice(2).join(' ')}`);
  if (status) sh(`${compose} logs --no-color --tail=200`);
} finally {
  if (!process.env.E2E_KEEP_STACK) sh(`${compose} down -v --remove-orphans`);
}
process.exit(status);
