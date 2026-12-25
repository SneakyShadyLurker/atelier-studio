import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertLocalOnlyEnv,
  parseEnvText,
  parsePort,
  resolveDevUser,
  startDevProxy,
} from './dev-proxy.ts';
import {
  API_WORKSPACE_DEV_ARGS,
  acquireDataDirLock,
  assertPortFree,
  buildStarterEnv,
  parseDevMode,
  preflightLocalSession,
  prepareLocalEnv,
  waitForReadyJson,
} from './dev.ts';

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'atelier-dev-script-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'api'), { recursive: true });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('dev-proxy helpers', () => {
  test('parseEnvText handles comments, blank lines, export prefix, quotes, and escapes', () => {
    const parsed = parseEnvText([
      '# comment',
      '',
      'DATA_DIR="/tmp/my \\"quoted\\" \\\\ data"',
      "API_HOST='127.0.0.1'",
      'export API_PORT=8786',
      'EMPTY=',
    ].join('\n'));
    expect(parsed).toEqual({
      DATA_DIR: '/tmp/my "quoted" \\ data',
      API_HOST: '127.0.0.1',
      API_PORT: '8786',
      EMPTY: '',
    });
  });

  test('resolveDevUser defaults to alice and rejects invalid usernames', () => {
    expect(resolveDevUser(undefined)).toBe('alice');
    expect(resolveDevUser('  ')).toBe('alice');
    expect(resolveDevUser('bob_1')).toBe('bob_1');
    expect(() => resolveDevUser('..bad')).toThrow('Invalid ATELIER_DEV_USER');
    expect(() => resolveDevUser('bad user')).toThrow('Invalid ATELIER_DEV_USER');
  });

  test('assertLocalOnlyEnv refuses production, non-127.0.0.1 hosts, and padded or custom auth headers', () => {
    expect(() => { assertLocalOnlyEnv({ NODE_ENV: 'production' }); }).toThrow('NODE_ENV=production');
    expect(() => { assertLocalOnlyEnv({ TRUSTED_PROXY_KEY: 'secret' }); }).toThrow('TRUSTED_PROXY_KEY');
    expect(() => { assertLocalOnlyEnv({ TRUSTED_PROXY_KEY: ' ' }); }).toThrow('TRUSTED_PROXY_KEY');
    expect(() => { assertLocalOnlyEnv({ STORAGE_ROOT_RECIPIENT: 'age1pq1test' }); }).toThrow('STORAGE_ROOT_RECIPIENT');
    expect(() => { assertLocalOnlyEnv({ API_HOST: '0.0.0.0' }); }).toThrow('127.0.0.1');
    expect(() => { assertLocalOnlyEnv({ API_HOST: '::1' }); }).toThrow('127.0.0.1');
    expect(() => { assertLocalOnlyEnv({ API_HOST: ' 127.0.0.1 ' }); }).toThrow('127.0.0.1');
    expect(() => { assertLocalOnlyEnv({ API_HOST: '   ' }); }).toThrow('127.0.0.1');
    expect(() => { assertLocalOnlyEnv({ AUTH_HEADER_USER: 'X-User' }); }).toThrow('AUTH_HEADER_USER');
    expect(() => { assertLocalOnlyEnv({ AUTH_HEADER_USER: ' Remote-User ' }); }).toThrow('AUTH_HEADER_USER');
    expect(() => { assertLocalOnlyEnv({ AUTH_HEADER_USER: '   ' }); }).toThrow('AUTH_HEADER_USER');
    expect(() => { assertLocalOnlyEnv({ API_HOST: '127.0.0.1', AUTH_HEADER_USER: 'remote-user' }); }).not.toThrow();
    expect(() => { assertLocalOnlyEnv({ API_HOST: '', AUTH_HEADER_USER: '' }); }).not.toThrow();
    expect(() => parsePort('   ', 8786, 'API_PORT')).toThrow('API_PORT');
  });

  test('startDevProxy strips spoofed Remote-* headers and injects fixed Remote-User on loopback', async () => {
    let seenHeaders: Record<string, string | null> = {};
    let seenMethod = '';
    let seenBody = '';
    const upstream = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(req) {
        seenMethod = req.method;
        seenBody = await req.text();
        seenHeaders = {
          user: req.headers.get('Remote-User'),
          groups: req.headers.get('Remote-Groups'),
          name: req.headers.get('Remote-Name'),
          email: req.headers.get('Remote-Email'),
        };
        return Response.json({ ok: true });
      },
    });
    const proxy = startDevProxy({ apiPort: upstream.port ?? 0, proxyPort: 0, user: 'alice' });
    try {
      const response = await fetch(`http://127.0.0.1:${proxy.port}/api/test`, {
        method: 'POST',
        headers: {
          'Remote-User': 'attacker',
          'Remote-Groups': 'admins',
          'Remote-Name': 'Attacker',
          'Remote-Email': 'a@example.com',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ hello: 'world' }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(seenMethod).toBe('POST');
      expect(seenBody).toBe('{"hello":"world"}');
      expect(seenHeaders).toEqual({
        user: 'alice',
        groups: null,
        name: null,
        email: null,
      });
    } finally {
      await proxy.stop(true);
      await upstream.stop(true);
    }
  });

  test('startDevProxy returns 502 when upstream is unavailable and streams SSE responses', async () => {
    const deadProbe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('ok') });
    const deadPort = deadProbe.port ?? 0;
    await deadProbe.stop(true);

    const proxyDown = startDevProxy({ apiPort: deadPort, proxyPort: 0, user: 'alice' });
    try {
      const res = await fetch(`http://127.0.0.1:${proxyDown.port}/api/models`);
      expect(res.status).toBe(502);
      expect(await res.json()).toMatchObject({ error: 'api_unavailable' });
    } finally {
      await proxyDown.stop(true);
    }

    const sseUpstream = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch() {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('event: ping\ndata: 1\n\n'));
              controller.close();
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      },
    });
    const proxySse = startDevProxy({ apiPort: sseUpstream.port ?? 0, proxyPort: 0, user: 'alice' });
    try {
      const res = await fetch(`http://127.0.0.1:${proxySse.port}/api/events`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/event-stream');
      expect(await res.text()).toBe('event: ping\ndata: 1\n\n');
    } finally {
      await proxySse.stop(true);
      await sseUpstream.stop(true);
    }
  });
});

describe('prepareLocalEnv and startup guards', () => {
  test('creates starter api/.env and data/ on first run with mode 0600', () => {
    const repo = makeTempRepo();
    const plan = prepareLocalEnv(repo, {});
    expect(plan.createdEnv).toBe(true);
    expect(plan.apiPort).toBe(8786);
    expect(plan.proxyPort).toBe(8787);
    expect(plan.user).toBe('alice');
    expect(existsSync(plan.dataDir)).toBe(true);
    expect(existsSync(plan.envPath)).toBe(true);
    expect(statSync(plan.envPath).mode & 0o777).toBe(0o600);
    const env = parseEnvText(readFileSync(plan.envPath, 'utf8'));
    expect(env.DATA_DIR).toBe(join(repo, 'data'));
    expect(env.ENABLE_MOCK_PROVIDER).toBe('true');
    expect(env.PROMPT_LIBRARY_USERS).toBe('alice');
    expect(env.TEXT_PROVIDER_ADMINS).toBe('alice');
  });

  test('preserves an existing api/.env untouched and pins validated API overrides', () => {
    const repo = makeTempRepo();
    const customData = join(repo, 'custom-data');
    mkdirSync(customData, { recursive: true });
    const envPath = join(repo, 'api', '.env');
    const original = `DATA_DIR=${customData}\nENABLE_MOCK_PROVIDER=true\n`;
    writeFileSync(envPath, original, 'utf8');

    const plan = prepareLocalEnv(repo, {});
    expect(plan.createdEnv).toBe(false);
    expect(plan.dataDir).toBe(customData);
    expect(plan.apiPort).toBe(8786);
    expect(plan.apiOverrides).toEqual({ DATA_DIR: customData, API_HOST: '127.0.0.1', API_PORT: '8786' });
    expect(readFileSync(envPath, 'utf8')).toBe(original);
  });

  test('rejects relative DATA_DIR, tilde DATA_DIR, production marker, and port 8787', () => {
    const repoRel = makeTempRepo();
    mkdirSync(join(repoRel, 'data'), { recursive: true });
    mkdirSync(join(repoRel, 'api', 'data'), { recursive: true });
    writeFileSync(join(repoRel, 'api', '.env'), 'DATA_DIR=data\nAPI_PORT=8786\n', 'utf8');
    expect(() => prepareLocalEnv(repoRel, {})).toThrow('absolute directory path');

    const repoTilde = makeTempRepo();
    writeFileSync(join(repoTilde, 'api', '.env'), 'DATA_DIR=~/atelier-data\nAPI_PORT=8786\n', 'utf8');
    expect(() => prepareLocalEnv(repoTilde, {})).toThrow('starts with "~"');

    const repoProd = makeTempRepo();
    const prodData = join(repoProd, 'prod-data');
    mkdirSync(prodData, { recursive: true });
    writeFileSync(join(prodData, '.atelier-data-volume'), 'marker', 'utf8');
    writeFileSync(join(repoProd, 'api', '.env'), `DATA_DIR=${prodData}\nAPI_PORT=8786\n`, 'utf8');
    expect(() => prepareLocalEnv(repoProd, {})).toThrow('.atelier-data-volume');

    const repoPort = makeTempRepo();
    const data2 = join(repoPort, 'd');
    mkdirSync(data2, { recursive: true });
    writeFileSync(join(repoPort, 'api', '.env'), `DATA_DIR=${data2}\nAPI_PORT=8787\n`, 'utf8');
    expect(() => prepareLocalEnv(repoPort, {})).toThrow('collides');
  });

  test('round-trips spaces, double quotes, and backslashes in starter DATA_DIR and uses ATELIER_DEV_USER', () => {
    const trickyPath = '/tmp/my "atelier" \\ data';
    const starter = buildStarterEnv(trickyPath, 'alice');
    expect(parseEnvText(starter).DATA_DIR).toBe(trickyPath);

    const repo = makeTempRepo();
    const plan = prepareLocalEnv(repo, { ATELIER_DEV_USER: 'bob' });
    expect(plan.user).toBe('bob');
    const env = parseEnvText(readFileSync(plan.envPath, 'utf8'));
    expect(env.PROMPT_LIBRARY_USERS).toBe('bob');
    expect(env.TEXT_PROVIDER_ADMINS).toBe('bob');
  });

  test('acquireDataDirLock fails closed on live, empty, corrupt, stale, and concurrent contention', async () => {
    const repo = makeTempRepo();
    const dataDir = join(repo, 'data');
    mkdirSync(dataDir, { recursive: true });
    const lockPath = join(dataDir, '.atelier-dev.lock');

    // Live owner blocks contenders and releases cleanly.
    const release = acquireDataDirLock(dataDir, process.pid);
    try {
      expect(() => acquireDataDirLock(dataDir, process.pid)).toThrow('already using');
    } finally {
      release();
    }
    expect(existsSync(lockPath)).toBe(false);

    // Empty lock (simulating another launcher mid-creation before writing its PID) fails closed without unlinking.
    writeFileSync(lockPath, '', 'utf8');
    expect(() => acquireDataDirLock(dataDir, process.pid)).toThrow('delete');
    expect(existsSync(lockPath)).toBe(true);
    expect(readFileSync(lockPath, 'utf8')).toBe('');
    rmSync(lockPath);

    // Corrupt / non-numeric lock fails closed without unlinking.
    writeFileSync(lockPath, 'not-a-pid\n', 'utf8');
    expect(() => acquireDataDirLock(dataDir, process.pid)).toThrow('delete');
    expect(readFileSync(lockPath, 'utf8')).toBe('not-a-pid\n');
    rmSync(lockPath);

    // Stale lock (dead PID) fails closed with manual recovery instructions and stays intact.
    writeFileSync(lockPath, '99999999\n', 'utf8');
    expect(() => acquireDataDirLock(dataDir, process.pid)).toThrow('stale lock file');
    expect(readFileSync(lockPath, 'utf8')).toBe('99999999\n');
    rmSync(lockPath);

    // Release checks dev/ino so a stale releaser never unlinks a replacement lock.
    const staleRelease = acquireDataDirLock(dataDir, process.pid);
    rmSync(lockPath);
    const replacementRelease = acquireDataDirLock(dataDir, process.pid);
    try {
      staleRelease();
      expect(existsSync(lockPath)).toBe(true);
    } finally {
      replacementRelease();
    }
    expect(existsSync(lockPath)).toBe(false);

    // Multi-process simultaneous contention: winner holds the lock until all four
    // contenders report either ACQUIRED or expected CONTENDED, preventing sequential reuse.
    const devScriptPath = join(import.meta.dir, 'dev.ts');
    const snippet = [
      `import { acquireDataDirLock } from ${JSON.stringify(devScriptPath)};`,
      'try {',
      `  const release = acquireDataDirLock(${JSON.stringify(dataDir)});`,
      '  console.log("ACQUIRED");',
      '  const timer = setTimeout(() => { release(); process.exit(3); }, 4_000);',
      '  timer.unref();',
      '  await Bun.stdin.text();',
      '  clearTimeout(timer);',
      '  release();',
      '} catch (error) {',
      '  const message = error instanceof Error ? error.message : String(error);',
      '  if (message.includes("already using") || message.includes("is starting or left a lock file")) {',
      '    console.log("CONTENDED");',
      '  } else {',
      '    console.error("UNEXPECTED:", message);',
      '    process.exit(2);',
      '  }',
      '}',
    ].join('\n');
    const contenders = Array.from({ length: 4 }, () =>
      Bun.spawn([process.execPath, '-e', snippet], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' }),
    );
    const readFirstLine = async (
      child: (typeof contenders)[number],
    ): Promise<string> => {
      const reader = child.stdout.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      const deadline = Date.now() + 4_000;
      try {
        while (Date.now() < deadline) {
          const remaining = Math.max(1, deadline - Date.now());
          let timerId: ReturnType<typeof setTimeout> | undefined;
          const chunk = await Promise.race([
            reader.read(),
            new Promise<{ done: true; value: undefined; timedOut: true }>((resolve) => {
              timerId = setTimeout(() => {
                resolve({ done: true, value: undefined, timedOut: true });
              }, remaining);
            }),
          ]);
          if (timerId !== undefined) clearTimeout(timerId);
          if ('timedOut' in chunk) {
            throw new Error('Timed out waiting for lock contender outcome.');
          }
          if (chunk.value) {
            buf += decoder.decode(chunk.value, { stream: true });
            const nl = buf.indexOf('\n');
            if (nl !== -1) return buf.slice(0, nl).trim();
          }
          if (chunk.done) {
            const stderrText = await new Response(child.stderr).text();
            throw new Error(`Contender exited without status line (stderr: ${stderrText.trim()}).`);
          }
        }
        throw new Error('Timed out waiting for lock contender outcome.');
      } finally {
        reader.releaseLock();
      }
    };
    let exitCodes: number[];
    try {
      const outcomes = await Promise.all(contenders.map((child) => readFirstLine(child)));
      expect(outcomes.filter((o) => o === 'ACQUIRED')).toHaveLength(1);
      expect(outcomes.filter((o) => o === 'CONTENDED')).toHaveLength(3);
      expect(existsSync(lockPath)).toBe(true);
    } finally {
      for (const child of contenders) {
        try {
          await child.stdin.end();
        } catch {
          // Already closed.
        }
      }
      exitCodes = await Promise.all(
        contenders.map(async (child) => {
          let killTimer: ReturnType<typeof setTimeout> | undefined;
          try {
            return await Promise.race([
              child.exited,
              new Promise<number>((resolve) => {
                killTimer = setTimeout(() => {
                  child.kill('SIGKILL');
                  resolve(-1);
                }, 3_000);
              }),
            ]);
          } finally {
            if (killTimer !== undefined) clearTimeout(killTimer);
          }
        }),
      );
    }
    expect(exitCodes).toEqual([0, 0, 0, 0]);
    expect(existsSync(lockPath)).toBe(false);
  });

  test('assertPortFree rejects occupied IPv4 and IPv6 loopback ports and allows free ones', async () => {
    const occupied = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('ok') });
    const port = occupied.port ?? 0;
    try {
      await expect(assertPortFree(port, 'atelier-api')).rejects.toThrow(`Port ${port}`);
    } finally {
      await occupied.stop(true);
    }
    await expect(assertPortFree(port, 'atelier-api')).resolves.toBeUndefined();

    let occupiedV6: ReturnType<typeof Bun.serve> | undefined;
    try {
      occupiedV6 = Bun.serve({ hostname: '::1', port: 0, fetch: () => new Response('ok') });
    } catch {
      // Skip IPv6 assertion on IPv6-disabled hosts.
    }
    if (occupiedV6) {
      const v6Port = occupiedV6.port ?? 0;
      try {
        await expect(assertPortFree(v6Port, 'atelier-web', ['127.0.0.1', '::1'])).rejects.toThrow(`Port ${v6Port}`);
      } finally {
        await occupiedV6.stop(true);
      }
    }
  });

  test('preflightLocalSession blocks both launch orders between dev and dev:api and avoids double locking', async () => {
    expect(parseDevMode([])).toBe('all');
    expect(parseDevMode(['--api-only'])).toBe('api-only');
    expect(() => parseDevMode(['--unknown'])).toThrow('Unknown arguments');

    const rootPkg = JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(rootPkg.scripts.dev).toBe('bun run scripts/dev.ts');
    expect(rootPkg.scripts['dev:api']).toBe('bun run scripts/dev.ts --api-only');
    expect(API_WORKSPACE_DEV_ARGS).toEqual(['run', '--cwd', 'api', 'dev']);

    const repo = makeTempRepo();
    const dataDir = join(repo, 'data');
    mkdirSync(dataDir, { recursive: true });

    // Pick free ephemeral ports so the test never collides with a real session.
    const probeApi = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const apiPort = probeApi.port ?? 0;
    await probeApi.stop(true);
    const probeWeb = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const webPort = probeWeb.port ?? 0;
    await probeWeb.stop(true);

    // Order 1: combined `dev` starts first -> separate `dev:api` is blocked before spawning.
    const releaseAll = await preflightLocalSession({ dataDir, apiPort }, 'all', webPort);
    try {
      await expect(preflightLocalSession({ dataDir, apiPort }, 'api-only', webPort)).rejects.toThrow('already using');
    } finally {
      releaseAll();
    }

    // Order 2: separate `dev:api` starts first -> combined `dev` is blocked before spawning.
    const releaseApiOnly = await preflightLocalSession({ dataDir, apiPort }, 'api-only', webPort);
    try {
      await expect(preflightLocalSession({ dataDir, apiPort }, 'all', webPort)).rejects.toThrow('already using');
    } finally {
      releaseApiOnly();
    }

    // Occupied API port fails `api-only` preflight and releases its lock cleanly.
    const busyApi = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('ok') });
    try {
      await expect(
        preflightLocalSession({ dataDir, apiPort: busyApi.port ?? 0 }, 'api-only', webPort),
      ).rejects.toThrow(`Port ${busyApi.port}`);
      expect(existsSync(join(dataDir, '.atelier-dev.lock'))).toBe(false);
    } finally {
      await busyApi.stop(true);
    }
  });

  test('occupied web port returning HTML fails both preflight and waitForReadyJson', async () => {
    const repo = makeTempRepo();
    const dataDir = join(repo, 'data');
    mkdirSync(dataDir, { recursive: true });

    const probeApi = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const freeApiPort = probeApi.port ?? 0;
    await probeApi.stop(true);

    const htmlServer = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => new Response('<!doctype html><html><body>Other app</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    });
    const htmlPort = htmlServer.port ?? 0;

    const notReadyServer = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => Response.json({ ok: false }, { status: 200 }),
    });

    const readyServer = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => Response.json({ ok: true }, { status: 200 }),
    });

    try {
      // Preflight rejects the occupied web port and cleans up its data-dir lock.
      await expect(
        preflightLocalSession({ dataDir, apiPort: freeApiPort }, 'all', htmlPort),
      ).rejects.toThrow(`Port ${htmlPort}`);
      expect(existsSync(join(dataDir, '.atelier-dev.lock'))).toBe(false);

      // Even if a service grabs the port after preflight, HTML 200 and {ok:false} do not pass readiness.
      await expect(
        waitForReadyJson(`http://127.0.0.1:${htmlPort}/api/ready`, { exitCode: null }, 'atelier-web', 250, 40),
      ).rejects.toThrow('200 JSON {"ok":true}');

      await expect(
        waitForReadyJson(`http://127.0.0.1:${notReadyServer.port}/api/ready`, { exitCode: null }, 'atelier-web', 250, 40),
      ).rejects.toThrow('200 JSON {"ok":true}');

      // Child exiting early fails immediately instead of waiting for timeout.
      await expect(
        waitForReadyJson(`http://127.0.0.1:${htmlPort}/api/ready`, { exitCode: 1 }, 'atelier-web', 5_000, 40),
      ).rejects.toThrow('exited before becoming ready (code 1)');

      // Genuine 200 JSON {"ok":true} passes.
      await expect(
        waitForReadyJson(`http://127.0.0.1:${readyServer.port}/api/ready`, { exitCode: null }, 'atelier-web', 2_000, 40),
      ).resolves.toBeUndefined();
    } finally {
      await htmlServer.stop(true);
      await notReadyServer.stop(true);
      await readyServer.stop(true);
    }
  });
});
