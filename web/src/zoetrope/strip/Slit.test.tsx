import { afterEach, expect, test } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { memo, useLayoutEffect } from 'react';
import { useDownload } from '../../hooks/useTileMedia';
import { createDownloadSignal, type DownloadSignal } from './downloads';

afterEach(cleanup);

const Source = memo(function Source({ url, commit, signal }: {
  signal: DownloadSignal;
  url: string;
  commit: (source: string | undefined) => void;
}) {
  const source = useDownload(url, signal);
  useLayoutEffect(() => { commit(source); });
  return null;
});

test('release wakes only waiting pictures and a new fallback waits through the next gesture', () => {
  const cached: (string | undefined)[] = [];
  const cold: (string | undefined)[] = [];
  const local = (url: string | undefined) => { cached.push(url); };
  const remote = (url: string | undefined) => { cold.push(url); };
  const signal = createDownloadSignal();
  function tree(url = '/thumbnail') {
    return <>
      <Source signal={signal} url="blob:poster" commit={local} />
      <Source signal={signal} url={url} commit={remote} />
    </>;
  }
  signal.set(true);
  const { rerender } = render(tree());
  expect(cached).toEqual(['blob:poster']);
  expect(cold).toEqual([undefined]);
  act(() => { signal.set(false); });
  expect(cold).toEqual([undefined, '/thumbnail']);
  act(() => { signal.set(true); });
  expect(cold).toEqual([undefined, '/thumbnail']);
  rerender(tree('/original'));
  expect(cold.at(-1)).toBeUndefined();
  act(() => { signal.set(false); });
  expect(cold.at(-1)).toBe('/original');
  expect(cached).toEqual(['blob:poster']);
});
