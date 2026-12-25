import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { USER_ID_PATTERN } from '../api/src/user-id.ts';

export const DEFAULT_DEV_USER = 'alice';
export const DEFAULT_DEV_API_PORT = 8786;
export const DEFAULT_DEV_PROXY_PORT = 8787;
const MAX_PROXY_BODY_BYTES = 64 * 1024 * 1024;
const STRIPPED_AUTH_HEADERS = ['Remote-User', 'Remote-Groups', 'Remote-Name', 'Remote-Email'] as const;

export function parseEnvText(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) continue;
    const key = withoutExport.slice(0, eq).trim();
    let value = withoutExport.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      try {
        const decoded: unknown = JSON.parse(value);
        value = typeof decoded === 'string' ? decoded : value.slice(1, -1);
      } catch {
        value = value.slice(1, -1);
      }
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export function readApiEnvFile(repoRoot: string): Record<string, string> {
  const envPath = join(repoRoot, 'api', '.env');
  if (!existsSync(envPath)) return {};
  return parseEnvText(readFileSync(envPath, 'utf8'));
}

export function effectiveEnv(
  fileEnv: Readonly<Record<string, string>>,
  processEnv: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = { ...fileEnv };
  for (const [key, value] of Object.entries(processEnv)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

export function resolveDevUser(raw: string | undefined): string {
  const user = raw === undefined || raw.trim() === '' ? DEFAULT_DEV_USER : raw.trim();
  if (!USER_ID_PATTERN.test(user)) {
    throw new Error(`Invalid ATELIER_DEV_USER "${user}". Use letters, numbers, "_", "-", "@" or "." (no leading dot).`);
  }
  return user;
}

export function parsePort(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw === '') return fallback;
  const trimmed = raw.trim();
  const num = trimmed === '' ? NaN : Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`${name} must be an integer between 1 and 65535 (got ${JSON.stringify(raw)}).`);
  }
  return num;
}

export function assertLocalOnlyEnv(env: Readonly<Record<string, string | undefined>>): void {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run the local dev proxy with NODE_ENV=production.');
  }
  if (env.TRUSTED_PROXY_KEY !== undefined && env.TRUSTED_PROXY_KEY !== '') {
    throw new Error('Refusing to run the local dev proxy while TRUSTED_PROXY_KEY is set in the environment or api/.env.');
  }
  if (env.STORAGE_ROOT_RECIPIENT !== undefined && env.STORAGE_ROOT_RECIPIENT !== '') {
    throw new Error('Refusing to run the local dev proxy while STORAGE_ROOT_RECIPIENT is set in the environment or api/.env.');
  }
  const host = env.API_HOST;
  if (host !== undefined && host !== '' && host !== '127.0.0.1') {
    throw new Error(`Refusing to run local dev with API_HOST=${JSON.stringify(host)}. Set API_HOST=127.0.0.1 in api/.env.`);
  }
  const authHeader = env.AUTH_HEADER_USER;
  if (authHeader !== undefined && authHeader !== '' && authHeader.toLowerCase() !== 'remote-user') {
    throw new Error(
      `Refusing to run the local dev proxy with AUTH_HEADER_USER=${JSON.stringify(authHeader)}. Unset it or set AUTH_HEADER_USER=Remote-User.`,
    );
  }
}

export interface DevProxyOptions {
  readonly apiPort: number;
  readonly proxyPort?: number;
  readonly user?: string;
}

export function startDevProxy(options: DevProxyOptions): ReturnType<typeof Bun.serve> {
  const proxyPort = options.proxyPort ?? DEFAULT_DEV_PROXY_PORT;
  const user = resolveDevUser(options.user);
  if (options.apiPort === proxyPort) {
    throw new Error(
      `API_PORT (${options.apiPort}) matches the local sign-in proxy port (${proxyPort}). Set API_PORT=${DEFAULT_DEV_API_PORT} in api/.env.`,
    );
  }

  return Bun.serve({
    hostname: '127.0.0.1',
    port: proxyPort,
    idleTimeout: 0,
    maxRequestBodySize: MAX_PROXY_BODY_BYTES,
    async fetch(req) {
      const targetUrl = new URL(req.url);
      targetUrl.protocol = 'http:';
      targetUrl.hostname = '127.0.0.1';
      targetUrl.port = String(options.apiPort);

      const headers = new Headers(req.headers);
      for (const name of STRIPPED_AUTH_HEADERS) {
        headers.delete(name);
      }
      headers.set('Remote-User', user);

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      try {
        return await fetch(targetUrl, {
          method: req.method,
          headers,
          ...(hasBody && req.body !== null ? { body: req.body } : {}),
          redirect: 'manual',
        });
      } catch {
        return Response.json(
          { error: 'api_unavailable', message: `Local API on 127.0.0.1:${options.apiPort} is not reachable.` },
          { status: 502 },
        );
      }
    },
  });
}

if (import.meta.main) {
  try {
    const repoRoot = resolve(import.meta.dir, '..');
    const merged = effectiveEnv(readApiEnvFile(repoRoot), process.env);
    assertLocalOnlyEnv(merged);
    const apiPort = parsePort(merged.API_PORT, DEFAULT_DEV_API_PORT, 'API_PORT');
    const user = resolveDevUser(process.env.ATELIER_DEV_USER);
    const server = startDevProxy({ apiPort, proxyPort: DEFAULT_DEV_PROXY_PORT, user });
    console.log(
      `Local sign-in proxy listening on http://127.0.0.1:${server.port} -> http://127.0.0.1:${apiPort} (Remote-User: ${user}, loopback only)`,
    );
    const shutdown = () => {
      void server.stop(true);
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
