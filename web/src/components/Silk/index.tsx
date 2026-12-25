import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import { hangSilk, type SilkScene } from './engine';
import styles from './index.module.css';

interface SilkProps {
  /** Batch id: every tile of a batch is a window onto the same sheet. */
  sheet: string;
  /** Tile id: the finished tile carries on where its loading tile stood. */
  tile?: string | undefined;
  /** Being made: the cloth moves and its light is on. Otherwise it hangs still. */
  awake?: boolean;
  /** Sampler progress, 0 to 1: the light behind the cloth comes up with it.
   *  Without a report the light keeps what it reached. */
  develop?: number | undefined;
  /** The picture is there, and only has to load. */
  done?: boolean;
  /** A preview shows through; only the sheen of the cloth stays over it. */
  sheer?: boolean;
  /** Draws the cloth off the picture, once; `onOpened` follows. */
  open?: boolean;
  onOpened?: (() => void) | undefined;
}

/**
 * The picture before it exists: silk with a light behind it (docs/design.md,
 * "The wait"). Fills its positioned parent. Purely decorative.
 */
export function Silk({ sheet, tile, awake = false, develop, done = false, sheer = false, open = false, onOpened }: SilkProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<SilkScene | null>(null);
  const opened = useEffectEvent(() => { onOpened?.(); });

  // Layout effects: the cloth is on screen in the frame its tile appears in.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scene = hangSilk(canvas, { sheet, tile, onOpened: () => { opened(); } });
    sceneRef.current = scene;
    return () => {
      sceneRef.current = null;
      scene.destroy();
    };
  }, [sheet, tile]);

  useLayoutEffect(() => {
    sceneRef.current?.set({ awake, develop, done, sheer, open });
  }, [sheet, tile, awake, develop, done, sheer, open]);

  return <canvas ref={canvasRef} className={styles.silk} aria-hidden="true" data-silk={open ? 'opening' : awake ? 'awake' : 'rest'} />;
}
