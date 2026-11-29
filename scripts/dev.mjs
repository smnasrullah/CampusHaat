// `make dev`: the API and the web server in one terminal (the database is started, migrated and seeded by make first).
// Ctrl+C stops both; if one of them dies, the other is stopped too, so a half-running site cannot go unnoticed.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'backend');
const frontend = path.join(root, 'frontend');
const venv = path.join(backend, '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
const python = existsSync(venv) ? venv : 'python';
const port = process.env.API_PORT ?? '8000';

const children = [];
let stopping = false;
const stop = (code) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
};
const run = (name, command, args, cwd, env = {}) => {
  const child = spawn(command, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  child.on('error', (err) => { console.error(`${name} could not start: ${err.message}`); stop(1); });
  child.on('exit', (code) => { if (!stopping) console.error(`\n${name} stopped (exit ${code}); stopping the rest.`); stop(code ?? 1); });
  children.push(child);
};

run('api', python, ['-m', 'uvicorn', 'app.main:app', '--reload', '--host', '127.0.0.1', '--port', port, '--ws-max-size', '65536'], backend);
run('web', process.execPath, [path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js')], frontend, { VITE_API_TARGET: process.env.VITE_API_TARGET ?? `http://127.0.0.1:${port}` });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0));
