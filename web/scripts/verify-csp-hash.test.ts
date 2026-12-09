import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'bun:test';

const tmpRoots: string[] = [];

afterEach(() => {
  for (const root of tmpRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const SAMPLE_SCRIPT = 'document.documentElement.dataset.ready = "true";';
const SAMPLE_HASH = createHash('sha256').update(SAMPLE_SCRIPT, 'utf8').digest('base64');

function fullSecurityHeaders(csp: string): string {
  return `    add_header X-Frame-Options "DENY" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Permissions-Policy "camera=()" always;
    add_header Content-Security-Policy "${csp}; frame-ancestors 'none'" always;`;
}

function createFixture(options: {
  readonly csp?: string;
  readonly nginx: (csp: string) => string;
}): { dist: string; src: string; nginx: string } {
  const root = join(tmpdir(), `atelier-csp-${crypto.randomUUID()}`);
  const distDir = join(root, 'dist');
  mkdirSync(distDir, { recursive: true });
  tmpRoots.push(root);

  const dist = join(distDir, 'index.html');
  const src = join(root, 'index.html');
  const nginx = join(root, 'web.nginx.conf');
  const csp =
    options.csp ??
    `default-src 'self'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self' 'sha256-${SAMPLE_HASH}'; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'`;

  writeFileSync(dist, `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><script>${SAMPLE_SCRIPT}</script>`);
  writeFileSync(src, `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}">`);
  writeFileSync(nginx, options.nginx(csp));
  return { dist, src, nginx };
}

function makeInheritFixture(locationMode: 'merge' | 'off' | null): { dist: string; src: string; nginx: string } {
  return createFixture({
    csp: `default-src 'self'; img-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; script-src 'self' 'sha256-${SAMPLE_HASH}'; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'`,
    nginx: (csp) => `
server {
  add_header_inherit merge;
${fullSecurityHeaders(csp)}

  location ^~ /assets/ {
${locationMode === null ? '' : `    add_header_inherit ${locationMode};\n`}    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;
  }

  location / {
    try_files $uri $uri/ /index.html;
  }
}
`,
  });
}

async function runVerifier(paths: { dist: string; src: string; nginx: string }): Promise<{ exitCode: number; stderr: string }> {
  const proc = Bun.spawn({
    cmd: [process.execPath, 'scripts/verify-csp-hash.ts'],
    env: {
      ...process.env,
      ATELIER_VERIFY_CSP_DIST_INDEX: paths.dist,
      ATELIER_VERIFY_CSP_SRC_INDEX: paths.src,
      ATELIER_VERIFY_CSP_NGINX_CONF: paths.nginx,
    },
    stderr: 'pipe',
    stdout: 'pipe',
  });
  const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
  return { exitCode, stderr };
}

describe('verify-csp-hash', () => {
  test('passes when locations add a lone header under an inherited add_header_inherit merge', async () => {
    const { exitCode, stderr } = await runVerifier(makeInheritFixture(null));

    expect(stderr).toBe('');
    expect(exitCode).toBe(0);
  });

  test('fails when a location switches add_header inheritance off', async () => {
    const { exitCode, stderr } = await runVerifier(makeInheritFixture('off'));

    expect(exitCode).toBe(1);
    expect(stderr).toContain('location ^~ /assets/');
  });

  test('fails when the built meta CSP differs from the source meta CSP', async () => {
    const paths = makeInheritFixture(null);
    writeFileSync(paths.dist, `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'self'"><script>x()</script>`);
    const { exitCode, stderr } = await runVerifier(paths);

    expect(exitCode).toBe(1);
    expect(stderr).toContain('built index.html meta CSP differs');
  });

  test('fails when one CSP context is missing a required secure header', async () => {
    const paths = createFixture({
      nginx: (csp) => `
server {
${fullSecurityHeaders(csp)}

  location = /index.html {
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Permissions-Policy "camera=()" always;
    add_header Content-Security-Policy "${csp}; frame-ancestors 'none'" always;
  }
}
`,
    });
    const { exitCode, stderr } = await runVerifier(paths);

    expect(exitCode).toBe(1);
    expect(stderr).toContain('location = /index.html');
    expect(stderr).toContain('X-Content-Type-Options');
  });

  test('fails when a block adds a lone header but omits the full security set', async () => {
    // Server + index.html locations carry the full set; the /partial location
    // adds a lone Cache-Control, which under nginx semantics drops every inherited
    // security header — the footgun the guard must catch.
    const paths = createFixture({
      nginx: (csp) => `
server {
${fullSecurityHeaders(csp)}

  location = /index.html {
${fullSecurityHeaders(csp)}
  }

  location /partial {
    add_header Cache-Control "no-cache";
    try_files $uri =404;
  }
}
`,
    });
    const { exitCode, stderr } = await runVerifier(paths);

    expect(exitCode).toBe(1);
    expect(stderr).toContain('location /partial');
  });

  test('fails when a nested if block adds a lone header but omits the full set', async () => {
    // Server + location carry the full set, but a nested `if` block adds only a
    // lone header — under nginx semantics that if-context drops every inherited
    // security header.
    const paths = createFixture({
      nginx: (csp) => `
server {
${fullSecurityHeaders(csp)}

  location / {
${fullSecurityHeaders(csp)}
    if ($arg_debug) {
      add_header Cache-Control "no-cache";
    }
  }
}
`,
    });
    const { exitCode, stderr } = await runVerifier(paths);

    expect(exitCode).toBe(1);
    expect(stderr).toContain('if (');
  });

  test('real web/index.html agrees with infra/docker/web.nginx.conf and web.Dockerfile pins nginx >= 1.29.3', async () => {
    const repoRoot = resolve(import.meta.dir, '..', '..');
    const srcIndex = resolve(repoRoot, 'web', 'index.html');
    const nginxConf = resolve(repoRoot, 'infra', 'docker', 'web.nginx.conf');
    const { exitCode, stderr } = await runVerifier({ dist: srcIndex, src: srcIndex, nginx: nginxConf });
    expect(stderr).toBe('');
    expect(exitCode).toBe(0);

    // `add_header_inherit merge;` requires nginx 1.29.3+.
    const dockerfile = readFileSync(resolve(repoRoot, 'infra', 'docker', 'web.Dockerfile'), 'utf8');
    const match = /^FROM nginx:(\d+)\.(\d+)\.(\d+)/m.exec(dockerfile);
    expect(match).not.toBeNull();
    const [major, minor, patch] = [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])];
    expect(major > 1 || (major === 1 && (minor > 29 || (minor === 29 && patch >= 3)))).toBe(true);
  });
});
