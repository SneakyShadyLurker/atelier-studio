import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  DEFAULT_DEV_API_PORT,
  DEFAULT_DEV_PROXY_PORT,
  assertLocalOnlyEnv,
  effectiveEnv,
  parsePort,
  readApiEnvFile,
  resolveDevUser,
  startDevProxy,
} from './dev-proxy.ts';

const LOCK_FILENAME = '.atelier-dev.lock';
// Exceeds api/src/server.ts's 5 s SHUTDOWN_DRAIN_MS so graceful drain finishes before SIGKILL.
const CHILD_SHUTDOWN_GRACE_MS = 8_000;

export const DEFAULT_DEV_WEB_PORT = 5173;
export const API_WORKSPACE_DEV_ARGS = ['run', '--cwd', 'api', 'dev'] as const;
export type DevMode = 'all' | 'api-only';

export function parseDevMode(argv: readonly string[]): DevMode {
  if (argv.length === 0) return 'all';
  if (argv.length === 1 && argv[0] === '--api-only') return 'api-only';
  throw new Error(`Unknown arguments for scripts/dev.ts: ${argv.join(' ')}`);
}

export interface LocalEnvPlan {
  readonly createdEnv: boolean;
  readonly envPath: string;
  readonly dataDir: string;
  readonly apiPort: number;
  readonly proxyPort: number;
  readonly user: string;
  readonly apiOverrides: Readonly<Record<string, string>>;
}

function formatEnvValue(value: string): string {
  return /[\s#"'\\]/.test(value) ? JSON.stringify(value) : value;
}

export function buildStarterEnv(dataDir: string, user: string): string {
  return [
    '# Created by `bun run dev` for local use only. Never commit this file.',
    `DATA_DIR=${formatEnvValue(dataDir)}`,
    'API_HOST=127.0.0.1',
    `API_PORT=${DEFAULT_DEV_API_PORT}`,
    'ENABLE_MOCK_PROVIDER=true',
    `PROMPT_LIBRARY_USERS=${user}`,
    `TEXT_PROVIDER_ADMINS=${user}`,
    '',
  ].join('\n');
}

export function prepareLocalEnv(
  repoRoot: string,
  processEnv: Readonly<Record<string, string | undefined>> = process.env,
): LocalEnvPlan {
  const user = resolveDevUser(processEnv.ATELIER_DEV_USER);
  const envPath = join(repoRoot, 'api', '.env');
  let createdEnv = false;

  if (!existsSync(envPath)) {
    assertLocalOnlyEnv(processEnv);
    const defaultDataDir = join(repoRoot, 'data');
    mkdirSync(defaultDataDir, { recursive: true });
    const starter = buildStarterEnv(defaultDataDir, user);
    try {
      const fd = openSync(envPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
      try {
        writeSync(fd, starter, undefined, 'utf8');
      } finally {
        closeSync(fd);
      }
      createdEnv = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }

  const fileEnv = readApiEnvFile(repoRoot);
  const merged = effectiveEnv(fileEnv, processEnv);
  assertLocalOnlyEnv(merged);

  const dataDir = (merged.DATA_DIR ?? '').trim();
  if (dataDir === '') {
    throw new Error(`DATA_DIR is missing in ${envPath}. Set an absolute writable directory path.`);
  }
  if (dataDir === '~' || dataDir.startsWith('~/')) {
    throw new Error(`DATA_DIR in ${envPath} starts with "~". Use a full path instead, such as ${join(repoRoot, 'data')}.`);
  }
  if (!isAbsolute(dataDir)) {
    throw new Error(`DATA_DIR (${dataDir}) in ${envPath} must be an absolute directory path.`);
  }
  if (!existsSync(dataDir) || !statSync(dataDir).isDirectory()) {
    throw new Error(
      `DATA_DIR (${dataDir}) does not exist as a directory. Create it with \`mkdir -p "${dataDir}"\` or update ${envPath}.`,
    );
  }
  if (existsSync(join(dataDir, '.atelier-data-volume'))) {
    throw new Error(
      `Refusing to run local dev against ${dataDir}: it contains .atelier-data-volume (a production encrypted data volume).`,
    );
  }

  const apiPort = parsePort(merged.API_PORT, DEFAULT_DEV_API_PORT, 'API_PORT');
  if (apiPort === DEFAULT_DEV_PROXY_PORT) {
    throw new Error(
      `API_PORT (${apiPort}) collides with the local sign-in proxy on port ${DEFAULT_DEV_PROXY_PORT}. Set API_PORT=${DEFAULT_DEV_API_PORT} in ${envPath}.`,
    );
  }

  // Always pass the exact validated values to the API child so `api/` cannot
  // resolve a different directory, host, or port than what was verified.
  const apiOverrides: Record<string, string> = {
    DATA_DIR: dataDir,
    API_HOST: '127.0.0.1',
    API_PORT: String(apiPort),
  };

  return {
    createdEnv,
    envPath,
    dataDir,
    apiPort,
    proxyPort: DEFAULT_DEV_PROXY_PORT,
    user,
    apiOverrides,
  };
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function acquireDataDirLock(dataDir: string, ownerPid: number = process.pid): () => void {
  const lockPath = join(dataDir, LOCK_FILENAME);
  const payload = `${ownerPid}\n`;

  let fd: number;
  try {
    fd = openSync(lockPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;

    // Never unlink an existing lock automatically: fail closed so concurrent
    // launches cannot delete each other's lock during initialization or recovery.
    let existingRaw = '';
    try {
      existingRaw = readFileSync(lockPath, 'utf8').trim();
    } catch {
      // Unreadable or raced lock still fails closed below.
    }
    const existingPid = /^\d+$/.test(existingRaw) ? Number(existingRaw) : NaN;
    if (isPidAlive(existingPid)) {
      throw new Error(
        `Another local Atelier session (PID ${existingPid}) is already using ${dataDir}. Stop it before starting a new one.`,
        { cause: error },
      );
    }
    if (Number.isInteger(existingPid) && existingPid > 0) {
      throw new Error(
        `Found a stale lock file at ${lockPath} (PID ${existingPid} is no longer running). Confirm no Atelier process is using ${dataDir}, delete ${lockPath}, and try again.`,
        { cause: error },
      );
    }
    throw new Error(
      `Another local Atelier session is starting or left a lock file at ${lockPath}. Confirm no Atelier process is using ${dataDir}, delete ${lockPath}, and try again.`,
      { cause: error },
    );
  }

  let lockDev: number;
  let lockIno: number;
  try {
    writeSync(fd, payload, undefined, 'utf8');
    const stat = fstatSync(fd);
    lockDev = stat.dev;
    lockIno = stat.ino;
  } catch (error) {
    try {
      unlinkSync(lockPath);
    } catch {
      // Best-effort cleanup if writing or stating the new lock fails.
    }
    try {
      closeSync(fd);
    } catch {
      // Already closed.
    }
    throw error;
  }

  // Keep `fd` open until release so the kernel pins this inode and cannot reuse
  // it for a replacement lock while this callback is still live.
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      const current = statSync(lockPath);
      if (current.dev === lockDev && current.ino === lockIno) {
        unlinkSync(lockPath);
      }
    } catch {
      // Already removed.
    } finally {
      try {
        closeSync(fd);
      } catch {
        // Already closed.
      }
    }
  };
}

export async function assertPortFree(
  port: number,
  label: string,
  hosts: readonly string[] = ['127.0.0.1'],
): Promise<void> {
  for (const hostname of hosts) {
    try {
      const probe = Bun.serve({
        hostname,
        port,
        fetch: () => new Response(),
      });
      await probe.stop(true);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (hostname === '::1' && (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT')) {
        continue;
      }
      throw new Error(
        `Port ${port} (${label}) is already in use on ${hostname}. Stop the existing process before starting Atelier.`,
        { cause: error },
      );
    }
  }
}

export async function preflightLocalSession(
  plan: Pick<LocalEnvPlan, 'dataDir' | 'apiPort'>,
  mode: DevMode,
  webPort: number = DEFAULT_DEV_WEB_PORT,
): Promise<() => void> {
  const releaseLock = acquireDataDirLock(plan.dataDir);
  try {
    await assertPortFree(plan.apiPort, 'atelier-api');
    if (mode === 'all') {
      await assertPortFree(webPort, 'atelier-web', ['127.0.0.1', '::1']);
    }
    return releaseLock;
  } catch (error) {
    releaseLock();
    throw error;
  }
}

export interface ReadyProbeChild {
  readonly exitCode: number | null;
}

export async function waitForReadyJson(
  url: string,
  child: ReadyProbeChild,
  label: string,
  timeoutMs: number,
  pollIntervalMs = 150,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`${label} exited before becoming ready (code ${child.exitCode}).`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      const contentType = response.headers.get('content-type') ?? '';
      if (response.status === 200 && contentType.toLowerCase().includes('application/json')) {
        const body: unknown = await response.json();
        if (body !== null && typeof body === 'object' && (body as Record<string, unknown>).ok === true) {
          return;
        }
      }
    } catch {
      // Service is still starting or returned non-JSON.
    }
    await Bun.sleep(pollIntervalMs);
  }
  throw new Error(`${label} did not return 200 JSON {"ok":true} at ${url} within ${Math.round(timeoutMs / 1000)} s.`);
}

async function terminateChild(child: ReturnType<typeof Bun.spawn>): Promise<void> {
  if (child.exitCode !== null) return;
  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }
  const exited = await Promise.race([
    child.exited.then(() => true),
    Bun.sleep(CHILD_SHUTDOWN_GRACE_MS).then(() => false),
  ]);
  if (!exited) {
    try {
      child.kill('SIGKILL');
    } catch {
      // Already exited.
    }
    await child.exited;
  }
}

async function main(): Promise<void> {
  const mode = parseDevMode(process.argv.slice(2));
  const repoRoot = resolve(import.meta.dir, '..');
  const plan = prepareLocalEnv(repoRoot, process.env);

  if (plan.createdEnv) {
    console.log(`Created starter ${plan.envPath} and ${plan.dataDir} (local Mock Fast mode, admin: ${plan.user}).`);
  }

  let releaseLock: (() => void) | undefined;
  let proxy: ReturnType<typeof Bun.serve> | undefined;
  let apiChild: ReturnType<typeof Bun.spawn> | undefined;
  let webChild: ReturnType<typeof Bun.spawn> | undefined;
  let stopping = false;
  const isStopping = (): boolean => stopping;

  const stopAll = async (exitCode: number): Promise<never> => {
    if (stopping) {
      await Bun.sleep(CHILD_SHUTDOWN_GRACE_MS);
      process.exit(exitCode);
    }
    stopping = true;
    if (proxy) {
      void proxy.stop(true);
      proxy = undefined;
    }
    await Promise.all([
      webChild ? terminateChild(webChild) : Promise.resolve(),
      apiChild ? terminateChild(apiChild) : Promise.resolve(),
    ]);
    releaseLock?.();
    releaseLock = undefined;
    process.exit(exitCode);
  };

  process.on('SIGINT', () => {
    void stopAll(0);
  });
  process.on('SIGTERM', () => {
    void stopAll(0);
  });

  try {
    // Acquire the data-dir lock and verify ports BEFORE spawning the API so a
    // second launch (either `bun run dev` or `bun run dev:api`) cannot run
    // startup reconciliation against an active DB.
    releaseLock = await preflightLocalSession(plan, mode, DEFAULT_DEV_WEB_PORT);

    if (mode === 'api-only') {
      apiChild = Bun.spawn([process.execPath, ...API_WORKSPACE_DEV_ARGS], {
        cwd: repoRoot,
        env: { ...process.env, ...plan.apiOverrides },
        stdout: 'inherit',
        stderr: 'inherit',
      });
      const code = await apiChild.exited;
      if (!isStopping()) {
        await stopAll(code === 0 ? 0 : 1);
      }
      return;
    }

    proxy = startDevProxy({
      apiPort: plan.apiPort,
      proxyPort: plan.proxyPort,
      user: plan.user,
    });

    apiChild = Bun.spawn([process.execPath, ...API_WORKSPACE_DEV_ARGS], {
      cwd: repoRoot,
      env: { ...process.env, ...plan.apiOverrides },
      stdout: 'inherit',
      stderr: 'inherit',
    });

    await waitForReadyJson(`http://127.0.0.1:${plan.apiPort}/api/health`, apiChild, 'atelier-api', 25_000);

    webChild = Bun.spawn([process.execPath, 'run', '--cwd', 'web', 'dev'], {
      cwd: repoRoot,
      env: process.env,
      stdout: 'inherit',
      stderr: 'inherit',
    });

    // Probing /api/ready through Vite proves Vite -> proxy (:8787) -> API auth + SQLite.
    await waitForReadyJson(
      `http://localhost:${DEFAULT_DEV_WEB_PORT}/api/ready`,
      webChild,
      'atelier-web',
      25_000,
    );

    console.log('');
    console.log('Atelier is ready for local use (loopback only):');
    console.log(`  App:   http://localhost:${DEFAULT_DEV_WEB_PORT}  (signed in as ${plan.user})`);
    console.log(`  API:   http://127.0.0.1:${plan.apiPort}  (proxy on 127.0.0.1:${plan.proxyPort})`);
    console.log(`  Data:  ${plan.dataDir}`);
    console.log('  Press Ctrl+C to stop.');
    console.log('');

    const winner = await Promise.race([
      apiChild.exited.then((code) => ({ name: 'atelier-api', code })),
      webChild.exited.then((code) => ({ name: 'atelier-web', code })),
    ]);
    if (!isStopping()) {
      console.error(`${winner.name} stopped (exit code ${winner.code}). Shutting down.`);
      await stopAll(winner.code === 0 ? 0 : 1);
    }
  } catch (error) {
    if (!isStopping()) {
      console.error(error instanceof Error ? error.message : String(error));
      await stopAll(1);
    }
  }
}

if (import.meta.main) {
  await main();
}
