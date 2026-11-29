// Visual regression with the same pixels everywhere: only the browser runs in the official Playwright Linux image;
// the test runner and the stack under test stay on this machine.
//   node scripts/visual-docker.mjs                      compare with the committed screenshots
//   node scripts/visual-docker.mjs --update-snapshots   accept the current look (review the image diff in git)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { e2eDir } from './stack-env.mjs';

const version = JSON.parse(readFileSync(path.join(e2eDir, 'node_modules', '@playwright', 'test', 'package.json'), 'utf-8')).version;
const port = process.env.E2E_BROWSER_PORT ?? '3333';
const name = 'ch-e2e-browser';
const docker = (...args) => spawnSync('docker', args, { stdio: 'inherit' });

spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
const started = docker('run', '-d', '--rm', '--init', '--name', name, '-p', `127.0.0.1:${port}:${port}`, `mcr.microsoft.com/playwright:v${version}-noble`,
  'npx', '-y', `playwright@${version}`, 'run-server', '--port', port, '--host', '0.0.0.0');
if (started.status !== 0) process.exit(started.status ?? 1);

/** Docker accepts connections before the server inside listens: wait for an HTTP answer. */
const listening = () => new Promise((resolve) => {
  const socket = connect(Number(port), '127.0.0.1', () => socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n'));
  socket.once('data', () => { socket.destroy(); resolve(true); });
  for (const event of ['error', 'close']) socket.once(event, () => resolve(false));
});

let status = 1;
try {
  const deadline = Date.now() + 180_000;
  while (!(await listening())) {
    if (Date.now() > deadline) throw new Error('the browser server did not start');
    await new Promise((r) => setTimeout(r, 1000));
  }
  const cli = path.join(e2eDir, 'node_modules', '@playwright', 'test', 'cli.js');
  const run = spawnSync(process.execPath, [cli, 'test', '--project=visual', ...process.argv.slice(2)], {
    cwd: e2eDir, stdio: 'inherit', env: { ...process.env, E2E_BROWSER_WS: `ws://127.0.0.1:${port}/` },
  });
  status = run.status ?? 1;
} finally {
  docker('stop', name);
}
process.exit(status);
