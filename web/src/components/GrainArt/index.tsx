import { useEffect, useRef, type CSSProperties } from 'react';
import { decodeGrain, type GrainPicture } from './decode';
import { startGrainScene, type GrainScene } from './engine';
import styles from './index.module.css';

interface GrainAsset {
  readonly url: string;
  /** Width over height, known before the file arrives so nothing shifts. */
  readonly ratio: number;
  /** Display width in px: desktop, then phone (width < 768px). */
  readonly width: readonly [desktop: number, phone: number];
}

// The creatures of the empty, error and crash states. The masters live in
// web/art; web/scripts/build-grain.sh turns them into these files.
const ARTWORK = {
  // Ready to go: the first picture, and a place waiting for some.
  'empty-canvas': { url: new URL('../../assets/grain/hummingbird.bin', import.meta.url).href, ratio: 742 / 490, width: [380, 280] },
  'empty-search': { url: new URL('../../assets/grain/owl.bin', import.meta.url).href, ratio: 478 / 719, width: [170, 140] },
  // Fast asleep: nothing is waiting in the archive.
  'empty-archive': { url: new URL('../../assets/grain/dormouse.bin', import.meta.url).href, ratio: 733 / 586, width: [290, 220] },
  // Cells to fill, like the slots of a template.
  'empty-templates': { url: new URL('../../assets/grain/bee.bin', import.meta.url).href, ratio: 711 / 549, width: [300, 230] },
  // Four in a row on a wire.
  'empty-lists': { url: new URL('../../assets/grain/swallows.bin', import.meta.url).href, ratio: 640 / 402, width: [350, 260] },
  // One animal, every colour.
  'empty-dimensions': { url: new URL('../../assets/grain/chameleon.bin', import.meta.url).href, ratio: 708 / 439, width: [350, 260] },
  'empty-settings': { url: new URL('../../assets/grain/tortoise.bin', import.meta.url).href, ratio: 756 / 513, width: [290, 220] },
  'empty-picker': { url: new URL('../../assets/grain/ladybird.bin', import.meta.url).href, ratio: 622 / 640, width: [170, 140] },
  // Eight arms, one for every idea.
  'empty-brainstorm': { url: new URL('../../assets/grain/octopus.bin', import.meta.url).href, ratio: 642 / 572, width: [230, 190] },
  // The one that talks.
  'empty-text-models': { url: new URL('../../assets/grain/macaw.bin', import.meta.url).href, ratio: 619 / 640, width: [250, 190] },
  // Rolled up and not opening.
  'state-error': { url: new URL('../../assets/grain/hedgehog.bin', import.meta.url).href, ratio: 741 / 677, width: [210, 160] },
  // A bug on its back.
  crash: { url: new URL('../../assets/grain/beetle.bin', import.meta.url).href, ratio: 640 / 427, width: [320, 230] },
} as const satisfies Record<string, GrainAsset>;

export type GrainArtId = keyof typeof ARTWORK;

const pictures = new Map<string, Promise<GrainPicture>>();

function loadPicture(url: string): Promise<GrainPicture> {
  const known = pictures.get(url);
  if (known) return known;
  const loading = (async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Artwork ${String(response.status)}`);
    return decodeGrain(await response.arrayBuffer());
  })();
  pictures.set(url, loading);
  // A failed file may be asked for again by the next state that shows it.
  loading.catch(() => { pictures.delete(url); });
  return loading;
}

const matches = (query: string): boolean => typeof matchMedia === 'function' && matchMedia(query).matches;

interface GrainArtProps {
  id: GrainArtId;
  className?: string | undefined;
}

/**
 * A creature drawn from a few thousand coloured grains (design: Grain). Purely
 * decorative: it holds its space from the first frame, and a file that never
 * arrives leaves the state's words and action untouched.
 */
export function GrainArt({ id, className }: GrainArtProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const asset: GrainAsset = ARTWORK[id];
  const { url } = asset;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: GrainScene | null = null;
    let gone = false;
    const calm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    const refresh = () => { scene?.refresh(); };
    // The theme is an attribute on <html> (hooks/useTheme), not React state here.
    const theme = new MutationObserver(refresh);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
    size?.observe(canvas);
    const start = () => {
      loadPicture(url).then((picture) => {
        if (gone) return;
        scene?.destroy();
        scene = startGrainScene(canvas, picture, {
          still: calm?.matches === true,
          ink: () => ({
            dark: document.documentElement.dataset.theme === 'dark',
            forced: matches('(forced-colors: active)') ? 'CanvasText' : null,
          }),
        });
        canvas.dataset.drawn = 'true';
      }).catch(() => undefined);
    };
    start();
    // A scene takes its stillness at the start, so a changed setting starts it again.
    calm?.addEventListener('change', start);
    return () => {
      gone = true;
      calm?.removeEventListener('change', start);
      theme.disconnect();
      size?.disconnect();
      scene?.destroy();
    };
  }, [url]);

  const style = {
    '--art-ratio': String(asset.ratio),
    '--art-width-desktop': `${String(asset.width[0])}px`,
    '--art-width-phone': `${String(asset.width[1])}px`,
  } as CSSProperties;
  return (
    <canvas
      ref={canvasRef}
      className={className ? `${styles.art} ${className}` : styles.art}
      data-grain-art={id}
      aria-hidden="true"
      style={style}
    />
  );
}
