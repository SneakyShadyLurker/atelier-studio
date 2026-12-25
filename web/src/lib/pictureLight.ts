/** Sampling grid: enough to tell a coat from a wall, small enough to be free. */
const GRID = 12;
const MAX_KNOWN = 600;

const known = new Map<string, string | null>();
let context: CanvasRenderingContext2D | null | undefined;

function sampler(): CanvasRenderingContext2D | null {
  if (context !== undefined) return context;
  const canvas = document.createElement('canvas');
  canvas.width = GRID;
  canvas.height = GRID;
  context = canvas.getContext('2d', { willReadFrequently: true });
  return context;
}

const linear = (value: number): number => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
};

/**
 * The colour a set of RGBA pixels throws, or null for a picture without one.
 * Saturated pixels count for more than grey ones, so a red coat in a grey
 * street gives red. Lightness is fixed: the colour is a shadow, not a swatch.
 */
export function lightOf(pixels: Uint8ClampedArray): string | null {
  let sumA = 0;
  let sumB = 0;
  let weights = 0;
  for (let at = 0; at + 3 < pixels.length; at += 4) {
    if ((pixels[at + 3] ?? 0) < 128) continue;
    const [r, g, b] = [linear(pixels[at] ?? 0), linear(pixels[at + 1] ?? 0), linear(pixels[at + 2] ?? 0)];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const labB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const weight = 0.01 + Math.hypot(a, labB);
    sumA += a * weight;
    sumB += labB * weight;
    weights += weight;
  }
  if (weights === 0) return null;
  const a = sumA / weights;
  const b = sumB / weights;
  const chroma = Math.hypot(a, b);
  if (chroma < 0.012) return null;
  const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return `oklch(0.5 ${Math.min(0.17, chroma * 1.25).toFixed(3)} ${hue.toFixed(0)})`;
}

/** The colour already read for this picture; undefined until it was. */
export function knownPictureLight(key: string): string | null | undefined {
  return known.get(key);
}

/**
 * Reads the light of a decoded picture once and remembers it by key. Pixels
 * never leave this function. Null when the picture is grey or unreadable.
 */
export function readPictureLight(image: HTMLImageElement, key: string): string | null {
  const before = known.get(key);
  if (before !== undefined) return before;
  let light: string | null = null;
  try {
    const canvas = sampler();
    if (canvas) {
      canvas.clearRect(0, 0, GRID, GRID);
      canvas.drawImage(image, 0, 0, GRID, GRID);
      light = lightOf(canvas.getImageData(0, 0, GRID, GRID).data);
    }
  } catch {
    light = null;
  }
  if (known.size >= MAX_KNOWN) known.delete(known.keys().next().value ?? '');
  known.set(key, light);
  return light;
}

const PROPERTY = '--picture-light';

/**
 * Lights the element from its picture: at once when the colour is known, else
 * when the browser is idle, so a page of arriving pictures never waits for it.
 */
export function lightFrom(element: HTMLElement, image: HTMLImageElement, key: string): void {
  const apply = (light: string | null) => {
    if (light !== null) element.style.setProperty(PROPERTY, light);
  };
  const before = known.get(key);
  if (before !== undefined) { apply(before); return; }
  const read = () => { if (element.isConnected) apply(readPictureLight(image, key)); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(read, { timeout: 1200 });
  else setTimeout(read, 120);
}
