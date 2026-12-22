import { afterEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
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

test('both shells respect the Classic preference and follow the saved tone before sampling', () => {
  installMatchMedia(true);
  originalLocalStorage.setItem('atelier.theme', 'light');
  originalLocalStorage.setItem('atelier.room', 'follow');
  originalLocalStorage.setItem('atelier.tone', 'black');
  const root = document.documentElement;
  const { result, rerender } = renderHook((ui: 'classic' | 'zoetrope') => useTheme(ui), { initialProps: 'classic' });
  expect(root.dataset.theme).toBe('light');
  expect(root.dataset.room).toBeUndefined();
  rerender('zoetrope');
  expect(root.dataset.theme).toBe('dark');
  expect(root.dataset.room).toBe('black');
  expect(result.current.room).toBe('follow');
  act(() => { result.current.setRoom('white'); });
  expect(root.dataset.theme).toBe('light');
  expect(root.dataset.room).toBe('white');
  act(() => { result.current.toggle(); });
  expect(originalLocalStorage.getItem('atelier.room')).toBe('black');
  expect(originalLocalStorage.getItem('atelier.theme')).toBe('light');
  rerender('classic');
  expect(root.dataset.theme).toBe('light');
  expect(root.dataset.room).toBeUndefined();
});
