import { expect, test } from 'bun:test';
import { APP_VIEW_ARCHIVE, APP_VIEW_COLLECTIONS, APP_VIEW_PINNED, APP_VIEW_PROMPTS, APP_VIEW_TEXT_MODELS, APP_VIEW_UNSORTED, collectionView } from './atelier';
import { parseUrlState, serializeUrlState } from './urlState';

test('Line up round trips with a scope and a search', () => {
  for (const view of [APP_VIEW_UNSORTED, APP_VIEW_PINNED, collectionView('a+b & c')]) {
    const url = serializeUrlState(view, '  blue + gold  ', true);
    expect(url).toEndWith('&layout=lines');
    expect(parseUrlState(new URLSearchParams(url))).toEqual({ view, q: 'blue + gold', lineup: true });
    expect(parseUrlState(new URLSearchParams('layout=grid')).lineup).toBeUndefined();
  }
  expect(serializeUrlState(APP_VIEW_UNSORTED, '', true)).toBe('?layout=lines');
});

test('managed URLs ignore layout and never carry a stale Line up parameter', () => {
  for (const view of [APP_VIEW_ARCHIVE, APP_VIEW_COLLECTIONS, APP_VIEW_PROMPTS, APP_VIEW_TEXT_MODELS]) {
    const url = serializeUrlState(view, '', true);
    expect(url).not.toContain('layout');
    expect(parseUrlState(new URLSearchParams(url + '&layout=lines'))).toEqual({ view, q: '' });
  }
});
