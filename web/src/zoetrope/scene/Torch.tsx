import { useEffect, useRef } from 'react';
import { isReducedMotionPreferred } from '../../hooks/useReducedMotion';
import styles from './Scene.module.css';

/** A faint light the reader carries: it follows the pointer over the
 * concrete and brings out its grain. A transform only, one per frame, and
 * out of the way while something is dragged. */
export function Torch() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !window.matchMedia('(hover: hover)').matches) return;
    let frame = 0;
    let x = 0;
    let y = 0;
    const paint = () => {
      frame = 0;
      node.style.transform = `translate(${String(x)}px, ${String(y)}px)`;
      node.dataset.lit = '';
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.buttons || isReducedMotionPreferred()) return;
      ({ clientX: x, clientY: y } = event);
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const out = () => { delete node.dataset.lit; };
    window.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', out);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', out);
    };
  }, []);
  return <div ref={ref} className={styles.torch} />;
}
