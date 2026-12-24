import { useLayoutEffect, useState } from 'react';
import type { Ui } from '../lib/uiChoice';
import { createMediaQueryStore } from '../lib/mediaQueryStore';
import { localStorageOrUndefined, storageGet, storageRemove, storageSet } from '../lib/safeStorage';

export type Theme = 'light' | 'dark';
export type ThemeMode = Theme | 'system';

const STORAGE_KEY = 'atelier.theme';
// `prefers-color-scheme` is an external store, subscribed via
// useSyncExternalStore rather than mirrored into useState through an effect.
const systemDarkStore = createMediaQueryStore('(prefers-color-scheme: dark)');

function readMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  const stored = storageGet(localStorageOrUndefined(), STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') return stored;
  return 'system';
}


function resolve(mode: ThemeMode, systemDark: boolean): Theme {
  if (mode === 'light' || mode === 'dark') return mode;
  return systemDark ? 'dark' : 'light';
}

export interface ThemeApi {
  readonly mode: ThemeMode;
  readonly theme: Theme;
  readonly setMode: (mode: ThemeMode) => void;
  readonly toggle: () => void;
}

export function useTheme(ui: Ui = 'classic'): ThemeApi {
  const [mode, setModeState] = useState<ThemeMode>(readMode);
  const systemDark = systemDarkStore.useMatches();

  // The concrete building has one light. Classic keeps its own preference.
  const theme = ui === 'zoetrope' ? 'dark' : resolve(mode, systemDark);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.dataset.ui !== ui) root.dataset.ui = ui;
    if (root.dataset.theme !== theme) root.dataset.theme = theme;
  }, [ui, theme]);

  const setMode = (next: ThemeMode): void => {
    setModeState(next);
    if (next === 'system') {
      storageRemove(localStorageOrUndefined(), STORAGE_KEY);
    } else {
      storageSet(localStorageOrUndefined(), STORAGE_KEY, next);
    }
  };

  const toggle = (): void => {
    setMode(theme === 'dark' ? 'light' : 'dark');
  };

  return { mode, theme, setMode, toggle };
}
