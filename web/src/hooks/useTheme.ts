import { useLayoutEffect, useState } from 'react';
import { lastTone, readRoom, type Room, type Ui } from '../lib/uiChoice';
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
  readonly room: Room;
  readonly setRoom: (room: Room) => void;
  readonly mode: ThemeMode;
  readonly theme: Theme;
  readonly setMode: (mode: ThemeMode) => void;
  readonly toggle: () => void;
}

export function useTheme(ui: Ui = 'classic'): ThemeApi {
  const [mode, setModeState] = useState<ThemeMode>(readMode);
  const systemDark = systemDarkStore.useMatches();

  const [picked, setPicked] = useState(() => readRoom());
  const classic = resolve(mode, systemDark);
  const defaultTone = classic === 'dark' ? 'black' : 'white';
  const room = picked ?? defaultTone;
  const tone = room === 'follow' ? lastTone() ?? defaultTone : room;
  const theme = ui === 'classic' ? classic : tone === 'black' ? 'dark' : 'light';

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.ui = ui;
    root.dataset.theme = theme;
    if (ui === 'zoetrope') root.dataset.room = tone;
    else delete root.dataset.room;
  }, [ui, theme, tone]);

  const setRoom = (next: Room) => {
    setPicked(next);
    storageSet(localStorageOrUndefined(), 'atelier.room', next);
  };

  const setMode = (next: ThemeMode): void => {
    setModeState(next);
    if (next === 'system') {
      storageRemove(localStorageOrUndefined(), STORAGE_KEY);
    } else {
      storageSet(localStorageOrUndefined(), STORAGE_KEY, next);
    }
  };

  const toggle = (): void => {
    if (ui === 'zoetrope') setRoom(tone === 'black' ? 'white' : 'black');
    else setMode(theme === 'dark' ? 'light' : 'dark');
  };

  return { mode, theme, setMode, toggle, room, setRoom };
}
