import { useLayoutEffect, type RefObject } from 'react';
import type { Studio } from '../../app/useStudio';
import { useAtelierStore } from '../../store/atelier';
import { RoomSession, sample } from './tone';

const roomSession = new RoomSession();

function blocked() {
  return document.hidden || useAtelierStore.getState().viewerOpen
    || document.activeElement?.matches('input, textarea, [contenteditable="true"]') === true
    || document.querySelector('dialog[open], [role="menu"], [role="dialog"]:not([aria-hidden="true"])') !== null;
}

export function useRoom({ room, theme, setPictureTone }: Studio, stage: RefObject<HTMLElement | null>, id: string | null) {
  useLayoutEffect(() => {
    const node = stage.current;
    if (room !== 'follow' || !node || id === null) return;
    const selection = roomSession.select({
      id, current: theme === 'dark' ? 'black' : 'white', blocked, paint: setPictureTone,
      read() {
        const front = node.querySelector<HTMLElement>('[data-front]');
        if (front?.dataset.tile !== id) return null;
        const poster = front.querySelector<HTMLImageElement>('img:not([data-partial])');
        return poster ? sample(poster) : null;
      },
    });
    // The front can settle before the cache supplies an image. Load doesn't
    // bubble. Capture also covers replacement after fallback and Retry.
    node.addEventListener('load', selection.loaded, true);
    return () => {
      selection.stop();
      node.removeEventListener('load', selection.loaded, true);
    };
  }, [room, id, stage, theme, setPictureTone]);
}
