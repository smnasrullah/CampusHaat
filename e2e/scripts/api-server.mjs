// Migrates the throwaway database, loads the reference data, then runs the API (Playwright's webServer).
import { spawn, spawnSync } from 'node:child_process';
import { apiEnv, backendDir, python } from './stack-env.mjs';

const env = apiEnv();
const py = python();
const port = process.env.E2E_API_PORT ?? '8100';

for (const args of [['-m', 'alembic', 'upgrade', 'head'], ['-m', 'app.seed.seed']]) {
  const r = spawnSync(py, args, { cwd: backendDir, env, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const api = spawn(py, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', port, '--ws-max-size', '65536', '--log-level', 'warning'], { cwd: backendDir, env, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => api.kill(sig));
api.on('exit', (code) => process.exit(code ?? 0));
