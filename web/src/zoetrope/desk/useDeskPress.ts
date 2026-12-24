import { useRef, type MouseEvent, type PointerEvent } from 'react';
import { takePress, type DeskPress } from './deskSource';

// Freeze the painted action on pointer down. A keyboard click always
// belongs to the current sentence, even after an abandoned pointer press.
export function useDeskPress(submit: () => void) {
  const held = useRef<(DeskPress<() => void> & { tapped?: boolean }) | null>(null);
  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (event.isPrimary && event.button === 0) held.current = { pointer: event.pointerId, value: submit };
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      // WebKit can deliver a touch as a compatibility mouse click with
      // a different pointer id. Only pair it with a completed tap here.
      if (event.pointerType === 'touch' && held.current?.pointer === event.pointerId) held.current.tapped = true;
    },
    onPointerCancel() { held.current = null; },
    onClick(event: MouseEvent<HTMLButtonElement>) {
      const native = event.nativeEvent;
      const compatibility = held.current?.tapped && 'pointerType' in native && native.pointerType === 'mouse';
      const pointer = event.detail === 0 ? null
        : compatibility ? held.current?.pointer ?? null
        : 'pointerId' in native && typeof native.pointerId === 'number' ? native.pointerId : held.current?.pointer ?? null;
      const fire = takePress(held.current, pointer, submit);
      held.current = null;
      fire?.();
    },
  };
}
