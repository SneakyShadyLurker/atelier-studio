import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';

interface PackageManifest {
  workspaces?: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
  patchedDependencies?: Record<string, string>;
}

const EXACT_VERSION = String.raw`\d+(?:\.\d+)+(?:-[0-9A-Za-z.-]+)?`;
const EXACT_SPEC_RE = new RegExp(
  `^(?:${EXACT_VERSION}|workspace:\\*|npm:(?:@[a-z0-9._-]+/)?[a-z0-9._-]+@${EXACT_VERSION})$`,
);

interface LoadedManifest {
  readonly path: string;
  readonly manifest: PackageManifest;
}

function loadManifest(relativePath: string): PackageManifest {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), 'utf8')) as PackageManifest;
}

function allManifests(): LoadedManifest[] {
  const root = loadManifest('../../package.json');
  const workspaces = root.workspaces ?? [];
  return [
    { path: '../../package.json', manifest: root },
    ...workspaces.map((ws) => {
      const path = `../../${ws}/package.json`;
      return { path, manifest: loadManifest(path) };
    }),
  ];
}

test('every dependency, devDependency and override uses an exact pin', () => {
  for (const { path, manifest } of allManifests()) {
    const sections = [
      manifest.dependencies,
      manifest.devDependencies,
      path === '../../package.json' ? manifest.overrides : undefined,
    ];
    for (const section of sections) {
      if (!section) continue;
      for (const [name, spec] of Object.entries(section)) {
        expect(EXACT_SPEC_RE.test(spec), `${path}: ${name}@${spec}`).toBe(true);
      }
    }
  }
});

test('packages declared in multiple manifests share one version', () => {
  const seen = new Map<string, { version: string; from: string }>();
  for (const { path, manifest } of allManifests()) {
    for (const section of [manifest.dependencies, manifest.devDependencies]) {
      if (!section) continue;
      for (const [name, version] of Object.entries(section)) {
        const previous = seen.get(name);
        if (previous) {
          expect(version, `${name} differs between ${previous.from} and ${path}`).toBe(previous.version);
        } else {
          seen.set(name, { version, from: path });
        }
      }
    }
  }
});

test('@tanstack/*query* packages share one version across manifests', () => {
  const versions = new Set<string>();
  for (const { manifest } of allManifests()) {
    for (const section of [manifest.dependencies, manifest.devDependencies]) {
      if (!section) continue;
      for (const [name, version] of Object.entries(section)) {
        if (/^@tanstack\/.*query/.test(name)) versions.add(version);
      }
    }
  }
  expect(versions.size).toBe(1);
});

test('react and react-dom share one version', () => {
  const webManifest = loadManifest('../../web/package.json');
  expect(webManifest.dependencies?.react).toBeDefined();
  expect(webManifest.dependencies?.['react-dom']).toBe(webManifest.dependencies?.react);
});

test('every patchedDependencies entry matches an exact pinned version and exists on disk', () => {
  const pinned = new Map<string, Set<string>>();
  for (const { path, manifest } of allManifests()) {
    const sections = [
      manifest.dependencies,
      manifest.devDependencies,
      path === '../../package.json' ? manifest.overrides : undefined,
    ];
    for (const section of sections) {
      if (!section) continue;
      for (const [name, spec] of Object.entries(section)) {
        const versions = pinned.get(name) ?? new Set<string>();
        versions.add(spec);
        pinned.set(name, versions);
      }
    }
  }

  const rootManifest = loadManifest('../../package.json');
  const patched = rootManifest.patchedDependencies ?? {};
  for (const [key, patchPath] of Object.entries(patched)) {
    const at = key.lastIndexOf('@');
    expect(at, `patchedDependencies key missing @version: ${key}`).toBeGreaterThan(0);
    const name = key.slice(0, at);
    const version = key.slice(at + 1);
    expect(new RegExp(`^${EXACT_VERSION}$`).test(version), `patchedDependencies key must use an exact version: ${key}`).toBe(true);
    const declared = pinned.get(name);
    expect(declared, `patched package ${name} is not pinned in any workspace manifest or root override`).toBeDefined();
    expect([...(declared ?? [])], `patched version ${key} does not match pinned version for ${name}`).toEqual([version]);
    expect(existsSync(new URL(`../../${patchPath}`, import.meta.url)), `patch file missing: ${patchPath}`).toBe(true);
  }
});
