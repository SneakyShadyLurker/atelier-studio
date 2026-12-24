import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

const root = new URL('../src/', import.meta.url);

function source(path: string): string {
  return readFileSync(new URL(path, root), 'utf8');
}

describe('React 18 performance pattern source invariants', () => {
  test('PromptPicker defers template filtering behind the controlled query', () => {
    const text = source('components/PromptPicker/index.tsx');
    expect(text).toContain('useDeferredValue');
    expect(text).toContain('deferredQuery');
    expect(text).toContain('[data?.templates, deferredQuery]');
  });

  test('App builds one modelById map and threads it into render consumers and generation', () => {
    const text = source('app/useStudio.ts');
    expect(text).toContain('const modelById = useMemo');
    expect(text).toContain('useGenerate(modelById, destination.changed)');
    expect(source('app/ClassicShell.tsx')).toContain('modelById={modelById}');
    expect(source('app/AppDialogs.tsx')).toContain('modelById={modelById}');
  });
});
