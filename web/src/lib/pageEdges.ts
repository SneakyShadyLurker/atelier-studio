import { isIosWebKit } from './iosWebKit';
import { motionDurationMs } from './overlayDuration';

/* Safari on iPhone paints the status bar and the strip under its toolbar
   itself; nothing in the page reaches there. It reads two colours for them:

   - above the page, the background of <body>;
   - below it, an opaque fixed box at the bottom edge that spans the window (at
     least about 6px tall; one with a backdrop-filter, a mask, a clip or
     reduced opacity does not count), else <body> again.

   Left alone, every scrim, sheet and viewer therefore stopped short of the
   screen between two bars in the resting page's colour. Each layer that
   covers the page registers here while it is shown, and the two colours follow
   what the eye sees at each edge: the page (or the Composer) under every scrim
   on top of it, or the sheet standing on the bottom edge.

   Safari keeps a bottom colour until the box it came from leaves the render
   tree, so a new colour is a new element, and it reads neither colour again
   once a modal <dialog> is in the top layer. `retainPageEdge` says when a
   dialog has to let a frame paint before `showModal()`. A scrim that fades out
   leaves its last faint tint in the status bar for good; a box in the page's
   own colour, there for a moment after the fade, clears it. Verified on iOS 27.3,
   in a tab and as a Home Screen app. */

const EDGE_SCRIMS = ['--scrim', '--scrim-soft', '--scrim-tile', '--scrim-strong'] as const;
export type EdgeScrim = (typeof EDGE_SCRIMS)[number];

export interface EdgeLayer {
  /** The token this layer's scrim paints over everything below it. */
  readonly scrim: EdgeScrim;
  /** An opaque sheet (`--bg-elev`) stands on the bottom edge above the scrim. */
  readonly sheet?: boolean | undefined;
}

export interface PageEdgeRetention {
  /** Safari must paint a frame before a dialog enters the top layer. */
  readonly settles: boolean;
  /** Idempotent. */
  readonly release: () => void;
}

type Rgba = readonly [number, number, number, number];

/** The token formats of the ground and the scrims: as written, and as the
    build's CSS minifier rewrites them (`rgba()` becomes short or 8-digit hex). */
export function parseColor(value: string): Rgba | null {
  const text = value.trim();
  const digits = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text)?.[1];
  if (digits !== undefined) {
    const full = digits.length <= 4 ? Array.from(digits, (digit) => digit + digit).join('') : digits;
    const channel = (at: number) => parseInt(full.slice(at, at + 2), 16);
    return [channel(0), channel(2), channel(4), full.length === 8 ? channel(6) / 255 : 1];
  }
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(text);
  if (!rgba) return null;
  return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])];
}

function over(top: Rgba, below: Rgba): Rgba {
  const mix = (index: 0 | 1 | 2) => top[index] * top[3] + below[index] * (1 - top[3]);
  return [mix(0), mix(1), mix(2), 1];
}

const css = ([r, g, b]: Rgba) => `rgb(${String(Math.round(r))} ${String(Math.round(g))} ${String(Math.round(b))})`;

/** The colours at both edges with `layers` stacked bottom to top. */
export function edgeColors(
  layers: readonly EdgeLayer[],
  ground: { readonly page: Rgba; readonly surface: Rgba; readonly docked: boolean; readonly scrims: Readonly<Record<EdgeScrim, Rgba>> },
): { readonly top: string; readonly bottom: string } {
  let top = ground.page;
  let bottom = ground.docked ? ground.surface : ground.page;
  for (const layer of layers) {
    const scrim = ground.scrims[layer.scrim];
    top = over(scrim, top);
    bottom = layer.sheet ? ground.surface : over(scrim, bottom);
  }
  return { top: css(top), bottom: css(bottom) };
}

const layers: EdgeLayer[] = [];
let docked = 0;
let strip: HTMLElement | null = null;
let stripColor = '';
let topColor = '';

/** Looks (styles/global.css, `.pageEdge`) like what is already there. */
function createEdge(edge: 'top' | 'bottom', color: string): HTMLElement {
  const box = document.createElement('div');
  box.className = 'pageEdge';
  box.dataset.edge = edge;
  box.setAttribute('aria-hidden', 'true');
  box.style.background = color;
  document.body.append(box);
  return box;
}

/** Applies the current colours; true when Safari has a new one to read. */
function apply(): boolean {
  const root = document.documentElement;
  const tokens = getComputedStyle(root);
  const page = parseColor(tokens.getPropertyValue('--bg'));
  const surface = parseColor(tokens.getPropertyValue('--bg-elev'));
  const scrims = Object.fromEntries(EDGE_SCRIMS.map((name) => [name, parseColor(tokens.getPropertyValue(name))]));
  if (!page || !surface || Object.values(scrims).includes(null)) return false;
  const colors = edgeColors(layers, { page, surface, docked: docked > 0, scrims: scrims as Record<EdgeScrim, Rgba> });
  if (layers.length > 0) root.style.setProperty('--page-edge', colors.top);
  else root.style.removeProperty('--page-edge');
  const topChanged = colors.top !== topColor;
  topColor = colors.top;
  if (!isIosWebKit()) return false;

  // A Home Screen app runs to the bottom of the screen: no toolbar to colour.
  const toolbar = !window.matchMedia('(display-mode: standalone)').matches;
  const nextColor = toolbar && (layers.length > 0 || docked > 0) ? colors.bottom : '';
  if (nextColor === stripColor) return topChanged;
  strip?.remove();
  strip = null;
  stripColor = nextColor;
  if (nextColor === '') return true;
  strip = createEdge('bottom', nextColor);
  return true;
}

/** After the exit fade, and long enough for Safari to read the box. */
const CLEAR_DELAY_MS = 80;
const CLEAR_HOLD_MS = 120;
let clearTimer = 0;

function clearFadedTint(): void {
  if (!isIosWebKit()) return;
  window.clearTimeout(clearTimer);
  clearTimer = window.setTimeout(() => {
    const box = createEdge('top', topColor);
    window.setTimeout(() => { box.remove(); }, CLEAR_HOLD_MS);
  }, motionDurationMs('--dur-overlay', 160) + CLEAR_DELAY_MS);
}

/** Registers a layer over the page until it is released. */
export function retainPageEdge(layer: EdgeLayer): PageEdgeRetention {
  layers.push(layer);
  const settles = apply();
  let released = false;
  return {
    settles,
    release: () => {
      if (released) return;
      released = true;
      layers.splice(layers.indexOf(layer), 1);
      apply();
      clearFadedTint();
    },
  };
}

/** The phone Composer stands on the bottom edge while the caller holds this. */
export function retainPageDock(): () => void {
  docked += 1;
  apply();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    docked -= 1;
    apply();
  };
}

/** The theme changed: the same layers, new tokens. */
export function refreshPageEdges(): void {
  if (layers.length > 0 || docked > 0) apply();
}
