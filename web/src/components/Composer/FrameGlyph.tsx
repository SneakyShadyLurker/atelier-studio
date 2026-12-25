import type { Count } from '../../store/atelier';
import type { Ratio } from '@atelier/shared';
import type { CSSProperties } from 'react';
import { getRatioDefinition } from '../../lib/ratios';
import styles from './FrameGlyph.module.css';

/** A ratio as the shape it makes; it morphs when the value changes. */
export function RatioGlyph({ ratio }: { ratio: Ratio }) {
  const { w, h } = getRatioDefinition(ratio);
  const longest = Math.max(w, h);
  return (
    <span className={styles.box} aria-hidden="true">
      <span className={styles.frame} style={{ '--frame-w': w / longest, '--frame-h': h / longest } as CSSProperties} />
    </span>
  );
}

/** A count as that many frames. */
export function CountGlyph({ count }: { count: Count }) {
  return (
    <span className={styles.frames} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => <span key={index} className={styles.one} />)}
    </span>
  );
}
