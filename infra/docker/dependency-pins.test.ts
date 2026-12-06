import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

interface PackageManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
  patchedDependencies?: Record<string, string>;
}

const MANIFEST_PATHS = [
  '../../package.json',
  '../../api/package.json',
  '../../shared/package.json',
  '../../web/package.json',
] as const;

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
  return MANIFEST_PATHS.map((path) => ({ path, manifest: loadManifest(path) }));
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

test('root patchedDependencies is absent or empty', () => {
  const rootManifest = loadManifest('../../package.json');
  expect(Object.keys(rootManifest.patchedDependencies ?? {})).toEqual([]);
});
