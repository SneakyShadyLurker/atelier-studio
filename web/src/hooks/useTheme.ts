import { useCallback, useLayoutEffect, useState } from 'react';
import { lastTone, readRoom, type Room, type Tone, type Ui } from '../lib/uiChoice';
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
  readonly setPictureTone: (tone: Tone) => void;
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
  const [picture, setPicture] = useState(() => lastTone());
  const setPictureTone = useCallback((value: Tone) => {
    setPicture(value);
    storageSet(localStorageOrUndefined(), 'atelier.tone', value);
  }, []);
  const tone = room === 'follow' ? picture ?? defaultTone : room;
  const theme = ui === 'classic' ? classic : tone === 'black' ? 'dark' : 'light';

  useLayoutEffect(() => {
    const root = document.documentElement;
    const shift = ui === 'zoetrope' && room === 'follow' && root.dataset.ui === ui
      && root.dataset.room !== undefined && root.dataset.room !== tone;
    if (root.dataset.ui !== ui) root.dataset.ui = ui;
    if (root.dataset.theme !== theme) root.dataset.theme = theme;
    if (ui === 'classic') delete root.dataset.room;
    else if (root.dataset.room !== tone) root.dataset.room = tone;
    if (!shift) return;
    root.dataset.toneShift = tone;
    const clear = (event: AnimationEvent) => {
      if (event.target === root && event.animationName === 'room-shift') delete root.dataset.toneShift;
    };
    root.addEventListener('animationend', clear);
    root.addEventListener('animationcancel', clear);
    return () => {
      root.removeEventListener('animationend', clear);
      root.removeEventListener('animationcancel', clear);
      delete root.dataset.toneShift;
    };
  }, [ui, room, theme, tone]);

  const setRoom = (next: Room) => {
    if (next === 'follow') setPicture(tone);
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

  return { mode, theme, setMode, toggle, room, setRoom, setPictureTone };
}
