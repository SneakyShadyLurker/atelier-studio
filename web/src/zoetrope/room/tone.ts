import type { Tone } from '../../lib/uiChoice';

const EDGE = 16;
const REST = 250;
const HOLD = 1000;

/** Mean perceived brightness of opaque pixels in the downsampled picture.
 * A transparent border should not dim an otherwise bright picture. */
export function brightness(bytes: Uint8ClampedArray): number | null {
  let total = 0;
  let weight = 0;
  for (let i = 0; i + 3 < bytes.length; i += 4) {
    const alpha = bytes[i + 3] ?? 0;
    weight += alpha;
    total += alpha * (0.2126 * (bytes[i] ?? 0) + 0.7152 * (bytes[i + 1] ?? 0) + 0.0722 * (bytes[i + 2] ?? 0));
  }
  return weight === 0 ? null : total / (weight * 255);
}

/** Read the already displayed poster. Never request media to paint a room. */
export function sample(image: HTMLImageElement): number | null {
  if (!image.complete || !image.naturalWidth) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = EDGE;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, EDGE, EDGE);
    return brightness(context.getImageData(0, 0, EDGE, EDGE).data);
  } catch {
    // A cross-origin image can display even though pixels are unavailable.
    return null;
  }
}

export function toneFor(mean: number | null, current: Tone): Tone {
  if (mean === null) return current;
  return mean >= 0.46 ? 'white' : mean <= 0.36 ? 'black' : current;
}

interface Clock {
  now: () => number;
  after: (ms: number, fire: () => void) => () => void;
}

const browserClock: Clock = {
  now: () => performance.now(),
  after: (ms, fire) => {
    const timer = window.setTimeout(fire, ms);
    return () => { window.clearTimeout(timer); };
  },
};

interface Selection {
  id: string;
  current: Tone;
  read: () => number | null;
  blocked: () => boolean;
  paint: (tone: Tone) => void;
}

/** One memory and one rate limit across scope changes. A new selection
 * invalidates both a delayed read and a change waiting for the rate limit. */
export class RoomSession {
  private readonly means = new Map<string, number>();
  private lastChange = -Infinity;

  constructor(private readonly clock: Clock = browserClock) {}

  select({ id, current, read, blocked, paint }: Selection) {
    const due = Math.max(this.clock.now() + REST, this.lastChange + HOLD);
    let cancel: (() => void) | null = null;
    let finished = false;
    const attempt = () => {
      cancel = null;
      if (finished) return;
      const wait = due - this.clock.now();
      if (wait > 0 || blocked()) {
        cancel = this.clock.after(wait > 0 ? wait : REST, attempt);
        return;
      }
      const mean = this.means.get(id) ?? read();
      if (mean === null) return;
      this.means.set(id, mean);
      finished = true;
      const next = toneFor(mean, current);
      if (next !== current) this.lastChange = this.clock.now();
      paint(next);
    };
    attempt();
    return {
      loaded: () => { if (!cancel) attempt(); },
      stop: () => { finished = true; cancel?.(); },
    };
  }
}
