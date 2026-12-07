// `make db-up` (and so `make dev`) before anything else: say plainly that Docker is not running, instead of Docker's
// own "failed to connect to the docker API at npipe:////./pipe/..." message.
import { spawnSync } from 'node:child_process';

const { status, error } = spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 30_000 });
if (status !== 0) {
  console.error(
    error?.code === 'ENOENT'
      ? '\nDocker is not installed (or not on PATH). The database runs in Docker: install Docker Desktop, then try again.\n'
      : '\nDocker is not running, so there is no database. Start Docker Desktop (or the docker service), wait until it says it is running, then try again.\n',
  );
  process.exit(1);
}
