import { expect, test } from 'bun:test';
import { transform } from 'oxc-transform-react';

/*
 * Production code runs through React Compiler (vite.config.ts). The compiler
 * skips a whole component or hook when it meets a construct it cannot lower
 * (a `finally` clause, `for await`), silently: the app still works, only
 * without memoization. The shells re-render on every history write and every
 * keystroke, so a bail-out there costs the most. This test compiles every
 * module and allows only the bail-outs listed here, so the next `finally`
 * added to a component is caught at once. The feed's hot files must also each
 * report a compiled function: a file the compiler finds nothing in reports no
 * outcome at all.
 */
const HOT_FILES = [
  'src/App.tsx',
  'src/app/useStudio.ts',
  'src/app/ClassicShell.tsx',
  'src/app/AppDialogs.tsx',
  'src/components/Composer/index.tsx',
  'src/components/Batch/index.tsx',
  'src/components/Batch/BatchPrompt.tsx',
  'src/components/Batch/RelativeTime.tsx',
  'src/components/tile/ImageTile/index.tsx',
  'src/components/tile/LoadingTile/body.tsx',
  'src/components/tile/TilePlaceholder/index.tsx',
  'src/components/tile/FailedTile/index.tsx',
  'src/components/tile/ClipFrame/index.tsx',
  'src/components/InfiniteStatus/index.tsx',
  'src/components/Lightbox/index.tsx',
  'src/components/Lightbox/Content.tsx',
  'src/components/Toast/index.tsx',
  'src/hooks/useAbortableMutation.ts',
  'src/hooks/useAnimateFromTile.ts',
  'src/hooks/useAttachRefImages.ts',
  'src/hooks/useCachedMedia.ts',
  'src/hooks/useCharacterCardFromTile.ts',
  'src/hooks/useEditFromTile.ts',
  'src/hooks/useExtendFromTile.ts',
  'src/hooks/useHistory.ts',
  'src/hooks/useHistoryRefresh.ts',
  'src/hooks/useImageZoom.ts',
  'src/hooks/useReorderCollections.ts',
  'src/hooks/useRestore.ts',
];

const FINALLY = 'try/finally or `for await`';
const VIRTUALIZER = "TanStack Virtual's useVirtualizer returns functions that must not be memoized";
const KNOWN_BAILOUTS: Record<string, string> = {
  'src/components/Archive/index.tsx': VIRTUALIZER,
  'src/components/Canvas/index.tsx': VIRTUALIZER,
  'src/components/PromptPicker/index.tsx': VIRTUALIZER,
  'src/components/Sidebar/index.tsx': VIRTUALIZER,
  'src/components/Moss/Composition.tsx': FINALLY,
  'src/components/Moss/IdeogramComposition.tsx': FINALLY,
  'src/components/Moss/Review.tsx': FINALLY,
  'src/components/PromptManager/DimensionProposal/index.tsx': FINALLY,
  'src/components/StoryDialog/index.tsx': FINALLY,
  'src/hooks/useBrainstormCharacters.ts': FINALLY,
  'src/hooks/useGenerate.ts': FINALLY,
  'src/hooks/useRollQueueSubmit.ts': FINALLY,
};

const WEB = `${import.meta.dir}/..`;

test('every component and hook compiles, except the known bail-outs', async () => {
  const compiled = new Set<string>();
  const bailouts: string[] = [];
  const unexpected: string[] = [];
  const paths = [...new Bun.Glob('src/**/*.{ts,tsx}').scanSync({ cwd: WEB })]
    .filter((path) => !/\.(?:test\.tsx?|d\.ts)$/.test(path)).sort();
  const results = await Promise.all(paths.map(async (path) => {
    const source = await Bun.file(`${WEB}/${path}`).text();
    return { path, source, ...await transform(path, source, {
      reactCompiler: { outputMode: 'client', reportCompilationOutcomes: true },
    }) };
  }));
  for (const { path, source, compilationOutcomes = [], errors } of results) {
    unexpected.push(...errors.map((error) => `${path}: ${error.message}`));
    for (const { kind, reason, start } of compilationOutcomes) {
      if (kind === 'compiled') compiled.add(path);
      else {
        bailouts.push(path);
        if (!(path in KNOWN_BAILOUTS)) {
          unexpected.push(`${path}:${source.slice(0, start).split('\n').length}: ${reason ?? kind}`);
        }
      }
    }
  }
  expect(unexpected).toEqual([]);
  // One bail-out per listed file, and none that has started to compile.
  expect(bailouts).toEqual(Object.keys(KNOWN_BAILOUTS).sort());
  expect(HOT_FILES.filter((path) => !compiled.has(path))).toEqual([]);
});
