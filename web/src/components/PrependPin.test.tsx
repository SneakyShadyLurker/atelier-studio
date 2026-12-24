import { expect, mock, test } from 'bun:test';
import { render } from '@testing-library/react';
import { createRef } from 'react';
import { PrependPin, prependedRows } from './PrependPin';

const shown = [{ id: 'a' }, { id: 'b' }];
const older = [{ id: 'older' }, ...shown];

test('only an older page with the same newest batch qualifies for the end pin', () => {
  expect(prependedRows(shown, older)).toBe(true);
  expect(prependedRows([], older)).toBe(false);
  expect(prependedRows(shown, [...shown, { id: 'newer' }])).toBe(false);
  expect(prependedRows(shown, [...older, { id: 'newer' }])).toBe(false);
});

for (const [label, top, calls] of [
  ['a clamp as the dock folds', 15828, 1],
  ['a reader who moved away', 15804, 0],
  ['a return to the original end', 15882, 1],
] as const) {
  test('an older page distinguishes ' + label, () => {
    const scroller = createRef<HTMLDivElement>();
    const scrollToEnd = mock(() => undefined);
    const feed = (loaded: boolean) => <div ref={scroller} style={{ paddingBottom: loaded ? 166 : 220 }}>
      <PrependPin batches={loaded ? older : shown} height={loaded ? 22330 : 16352}
        scroller={scroller} scrollToEnd={scrollToEnd} />
    </div>;
    const { rerender } = render(feed(false));
    const element = scroller.current;
    if (!element) throw new Error('Missing scroller');
    // React takes the snapshot before the new padding and rows commit.
    Object.defineProperties(element, {
      clientHeight: { value: 830 },
      scrollHeight: { get: () => element.style.paddingBottom === '220px' ? 16712 : 22579 },
      scrollTop: { get: () => element.style.paddingBottom === '220px' ? 15882 : top },
    });
    rerender(feed(true));
    expect(scrollToEnd).toHaveBeenCalledTimes(calls);
  });
}
