// Builds the frontend as it ships and serves it with `vite preview`, proxying /api to the API under test.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { e2eDir } from './stack-env.mjs';

const frontend = path.resolve(e2eDir, '..', 'frontend');
const vite = path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js');
const env = { ...process.env, VITE_API_TARGET: `http://127.0.0.1:${process.env.E2E_API_PORT ?? '8100'}` };

if (!process.env.E2E_SKIP_BUILD) {
  const r = spawnSync(process.execPath, [vite, 'build'], { cwd: frontend, env, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
// --bypass-lock: the email-otp project runs a second preview of the same build, on its own port, in front of its own API
const web = spawn(process.execPath, [vite, 'preview', '--port', process.env.E2E_WEB_PORT ?? '4173', '--strictPort', '--bypass-lock'], { cwd: frontend, env, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => web.kill(sig));
web.on('exit', (code) => process.exit(code ?? 0));
