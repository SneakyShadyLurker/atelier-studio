import type { CSSProperties } from 'react';
import styles from './GenerateGlyph.module.css';

// Where each grain of the 3 by 3 picture strays to while nothing is being
// made: x and y in glyph units, and its size.
const GRAINS = [
  { x: 3, y: 3, dx: 1.1, dy: -0.7, r: 0.8 }, { x: 8, y: 3, dx: -0.6, dy: 1.1, r: 1.25 }, { x: 13, y: 3, dx: 0.5, dy: 0.9, r: 0.65 },
  { x: 3, y: 8, dx: -0.8, dy: -0.9, r: 1.2 }, { x: 8, y: 8, dx: 0.9, dy: 0.4, r: 1.5 }, { x: 13, y: 8, dx: -1.2, dy: 0.6, r: 1 },
  { x: 3, y: 13, dx: 1.3, dy: 0.3, r: 0.6 }, { x: 8, y: 13, dx: -0.4, dy: -0.8, r: 1.1 }, { x: 13, y: 13, dx: 0.3, dy: -1.1, r: 0.85 },
] as const;

/**
 * Loose grain that falls into a picture when Generate is pointed at or
 * focused, and ripples while a request is on its way.
 */
export function GenerateGlyph({ working = false }: { working?: boolean }) {
  return (
    <svg className={styles.glyph} viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false" data-working={working ? 'true' : undefined}>
      {GRAINS.map((grain, index) => (
        <circle
          key={index}
          cx={grain.x}
          cy={grain.y}
          r={1.6}
          style={{ '--stray': `${String(grain.dx)}px ${String(grain.dy)}px`, '--size': grain.r / 1.6, '--beat': (index % 3) + Math.floor(index / 3) } as CSSProperties}
        />
      ))}
    </svg>
  );
}
