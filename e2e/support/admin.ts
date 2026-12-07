/** The first admin of a worker: made with the bootstrap script (as on a real server), then logged in over the API. */
import { execFileSync, execSync } from 'node:child_process';
import { apiEnv, backendDir, python } from '../scripts/stack-env.mjs';
import { json, type Account, type Api } from './api.ts';
import { newEmail, newPhone, PASSWORD, tag } from './data.ts';
import { E2E_DIR, EXTERNAL } from './env.ts';
import { totp } from './totp.ts';

function runCreateAdmin(vars: Record<string, string>): string {
  // external stack: a shell command that runs `python -m app.scripts.create_admin` there, passing ADMIN_* through
  const command = process.env.E2E_ADMIN_CMD;
  if (command) return execSync(command, { cwd: E2E_DIR, env: { ...process.env, ...vars }, encoding: 'utf-8' });
  if (EXTERNAL) throw new Error('E2E_BASE_URL is set: also set E2E_ADMIN_CMD');
  return execFileSync(python(), ['-m', 'app.scripts.create_admin'], { cwd: backendDir, env: { ...apiEnv(), ...vars }, encoding: 'utf-8' });
}

export async function bootstrapAdmin(api: Api): Promise<Account> {
  const email = newEmail('admin');
  const phone = newPhone();
  const fullName = `E2E Admin ${tag()}`;
  const output = runCreateAdmin({ ADMIN_EMAIL: email, ADMIN_PHONE: phone, ADMIN_NAME: fullName, ADMIN_PASSWORD: '' });
  const generated = /password \(shown once\): (\S+)/.exec(output)?.[1];
  if (!generated) throw new Error('create_admin printed no password');
  // first login: set up the authenticator, replace the generated password, log in again
  const setup = await json(api.post('/auth/login', { identifier: email, password: generated, account_type: 'admin' }));
  const secret: string = setup.totp_secret;
  const first = await json(api.post('/auth/totp/confirm', { setup_token: setup.setup_token, code: await totp(secret) }));
  api.token = first.access_token;
  await json(api.post('/auth/password/change', { current_password: generated, new_password: PASSWORD }));
  const account = { email, phone, password: PASSWORD, secret, fullName, backupCodes: [] as string[], accountType: 'admin' as const };
  await api.login(account);
  const me = await json(api.get('/me'));
  return { ...account, id: me.id };
}
