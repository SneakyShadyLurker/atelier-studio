import { memo } from 'react';
import { Torch } from './Torch';
import styles from './Scene.module.css';

/** The building behind the interface: a slab with a sunbeam, the wall the
 * pictures stand in, a polished floor and the block that holds Generate.
 * Every part has its own texture and is placed by CSS, so the same parts
 * make every window size. Nothing here is content. */
export const Scene = memo(function Scene({ kind }: { kind: 'hall' | 'wall' }) {
  return <div className={styles.scene} data-scene={kind} aria-hidden="true">
    {kind === 'hall' && <>
      <div className={styles.screen} />
      <div className={styles.floor}><div className={styles.stripe} data-sun="" /></div>
    </>}
    <div className={styles.beam} />
    <div className={styles.slab}><div className={styles.shade} data-sun="" /><div className={styles.form} /></div>
    {kind === 'hall' && <>
      <div className={styles.edge} />
      <div className={styles.block}>
        <div className={styles.cast} /><div className={styles.top} /><div className={styles.end} /><div className={styles.face} />
      </div>
    </>}
    {kind === 'hall' && <div className={styles.pulse} data-pulse="" />}
    <Torch />
    {/* A letter cut through a wall shows the wall's thickness: a grey face at
        the upper left where light comes through, a lit one at the lower right
        where the sun falls in. The source colour picks the side by itself. */}
    <svg width="0" height="0" focusable="false">
      <defs>
        {([['cut', 1.7, 2.2, 9], ['cut-small', 0.8, 1.1, 5]] as const).map(([id, dx, dy, leak]) => <filter
          key={id} id={id} x="-4%" y="-10%" width="108%" height="124%" colorInterpolationFilters="sRGB">
          <feOffset in="SourceAlpha" dx={dx} dy={dy} result="down" />
          <feComposite in="SourceAlpha" in2="down" operator="out" result="upper" />
          <feFlood floodColor="#8f8f8f" />
          <feComposite in2="upper" operator="in" result="thick" />
          <feBlend in="thick" in2="SourceGraphic" mode="multiply" result="letters" />
          <feOffset in="SourceAlpha" dx={-dx} dy={-dy} result="up" />
          <feComposite in="SourceAlpha" in2="up" operator="out" result="lower" />
          <feFlood floodColor="#c4c4c4" />
          <feComposite in2="lower" operator="in" result="lit" />
          <feBlend in="lit" in2="letters" mode="screen" result="cut" />
          <feGaussianBlur in="SourceAlpha" stdDeviation={leak} result="soft" />
          <feFlood floodColor="#fff" floodOpacity=".32" />
          <feComposite in2="soft" operator="in" result="leak" />
          <feMerge><feMergeNode in="leak" /><feMergeNode in="cut" /></feMerge>
        </filter>)}
      </defs>
    </svg>
  </div>;
});
