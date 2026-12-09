import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import rootPackage from '../../package.json';

test('API runtime and both image builds pin the root Bun engine version', () => {
  for (const name of ['api.Dockerfile', 'web.Dockerfile']) {
    const dockerfile = readFileSync(new URL(name, import.meta.url), 'utf8');
    const versions = [...dockerfile.matchAll(/^FROM oven\/bun:([^\s]+) /gm)].map((match) => match[1]);
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.every((version) => version === rootPackage.engines.bun)).toBe(true);
  }
  expect(rootPackage.devDependencies['@types/bun']).toBe(rootPackage.engines.bun);
});

test('both dependency install stages copy persistent Bun patches before installing', () => {
  for (const name of ['api.Dockerfile', 'web.Dockerfile']) {
    const dockerfile = readFileSync(new URL(name, import.meta.url), 'utf8');
    const copyAt = dockerfile.indexOf('COPY patches ./patches');
    expect(copyAt).toBeGreaterThan(-1);
    expect(copyAt).toBeLessThan(dockerfile.indexOf('RUN bun install --frozen-lockfile'));
  }
  const vitePatchEntry = Object.entries(rootPackage.patchedDependencies).find(([key]) => key.startsWith('vite@'));
  expect(vitePatchEntry).toBeDefined();
  const patch = vitePatchEntry?.[1] ?? '';
  expect(readFileSync(new URL(`../../${patch}`, import.meta.url), 'utf8')).toContain('for (const fetch of parser.fetchAllImports(css)) await fetch();');
});
