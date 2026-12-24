import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, renderHook } from '@testing-library/react';
import { useTheme } from '../src/hooks/useTheme';

const originalMatchMedia = window.matchMedia.bind(window);
const originalLocalStorage = window.localStorage;

function installMatchMedia(initial: boolean) {
  const matches = initial;
  const media = {
    get matches() { return matches; },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: mock(() => undefined),
    removeEventListener: mock(() => undefined),
    dispatchEvent: mock(() => true),
  } as unknown as MediaQueryList;
  const queryMock = mock((query: string) => {
    if (query === '(prefers-color-scheme: dark)') return media;
    return {
      matches: false,
      media: query,
      onchange: null,
      addEventListener: mock(() => undefined),
      removeEventListener: mock(() => undefined),
      dispatchEvent: mock(() => true),
    } as unknown as MediaQueryList;
  });
  window.matchMedia = queryMock;
  return queryMock;
}

afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
  Object.defineProperty(window, 'localStorage', { configurable: true, value: originalLocalStorage });
  originalLocalStorage.clear();
  delete document.documentElement.dataset.ui;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.room;
  mock.restore();
});

describe('useTheme', () => {
  test('reuses the same system color MediaQueryList across snapshot reads', () => {
    const queryMock = installMatchMedia(false);
    window.localStorage.clear();

    const { rerender } = renderHook(() => useTheme());

    rerender();
    rerender();

    expect(queryMock).toHaveBeenCalledTimes(1);
  });
});

test('the concrete building is always dark and leaves the Classic preference alone', () => {
  installMatchMedia(false);
  originalLocalStorage.setItem('atelier.theme', 'light');
  // A profile from the earlier rooms must not bring one back.
  originalLocalStorage.setItem('atelier.room', 'white');
  const root = document.documentElement;
  const { rerender } = renderHook((ui: 'classic' | 'zoetrope') => useTheme(ui), { initialProps: 'classic' });
  expect(root.dataset.theme).toBe('light');
  rerender('zoetrope');
  expect(root.dataset.theme).toBe('dark');
  expect(root.dataset.room).toBeUndefined();
  expect(originalLocalStorage.getItem('atelier.theme')).toBe('light');
  rerender('classic');
  expect(root.dataset.theme).toBe('light');
});
