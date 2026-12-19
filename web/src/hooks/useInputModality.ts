import { useEffect } from 'react';

// Stamps the kind of the last input on <html> as `data-input`: 'pointer'
// after a press, 'keyboard' after a key. styles/global.css reads it to keep
// the focus ring for keyboard focus.
//
// `:focus-visible` alone does not settle that everywhere. An engine decides
// whether script-moved focus is "visible" from the element that held focus
// before, and WebKit does not focus a pressed button: a press that opens a
// dialog (or closes one back onto its opener) moves focus from nothing, which
// WebKit rings as keyboard focus. Mounted once by App.
export const INPUT_MODALITY_ATTRIBUTE = 'data-input';

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn']);

export function useInputModality(): void {
  useEffect(() => {
    const root = document.documentElement;
    const set = (kind: 'pointer' | 'keyboard') => {
      if (root.getAttribute(INPUT_MODALITY_ATTRIBUTE) !== kind) root.setAttribute(INPUT_MODALITY_ATTRIBUTE, kind);
    };
    const onPointerDown = () => { set('pointer'); };
    const onKeyDown = (event: KeyboardEvent) => {
      // A held modifier alone (a shift-click, a shortcut being formed) is not
      // keyboard navigation.
      if (!MODIFIER_KEYS.has(event.key)) set('keyboard');
    };
    // Capture on window: before any handler that moves focus in response.
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      root.removeAttribute(INPUT_MODALITY_ATTRIBUTE);
    };
  }, []);
}
