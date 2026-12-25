import type { GrainPicture } from './decode';

/** Share of the space between grains that a grain fills. */
const FILL = 0.84;
const GATHER_MS = 1100;
/** Reach and strength of the pointer, as fractions of the artwork width. */
const REACH = 0.13;
const PUSH = 0.05;
/** Time constant of a grain following the pointer or coming home. */
const FOLLOW_MS = 85;

export interface GrainScene {
  /** Repaint for a new size, pixel ratio or theme. */
  refresh: () => void;
  destroy: () => void;
}

interface SceneOptions {
  /** Draw the finished picture at once and never move. */
  still: boolean;
  /** Colours of the current theme; null keeps the palette as painted. */
  ink: () => { dark: boolean; forced: string | null };
}

/** Lifts paint that would vanish into the dark ground; hue and order stay. */
function liftForDark([r, g, b]: readonly [number, number, number]): string {
  const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const mix = light < 0.32 ? (0.32 - light) * 1.05 : 0;
  return `rgb(${String(Math.round(r + (232 - r) * mix))} ${String(Math.round(g + (212 - g) * mix))} ${String(Math.round(b + (240 - b) * mix))})`;
}

/**
 * Draws one grain artwork on a canvas. Grains gather from loose noise when the
 * scene starts, part around the pointer, and come home when it leaves. The
 * frame loop runs only while something moves.
 */
export function startGrainScene(canvas: HTMLCanvasElement, picture: GrainPicture, { still, ink }: SceneOptions): GrainScene | null {
  const context = canvas.getContext('2d');
  if (!context) return null;
  const { count, x, y, radius, palette, runs } = picture;
  const ox = new Float32Array(count);
  const oy = new Float32Array(count);
  const fromX = new Float32Array(count);
  const fromY = new Float32Array(count);
  const delay = new Float32Array(count);
  if (!still) {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const distance = 0.05 + Math.random() * 0.22;
      fromX[index] = Math.cos(angle) * distance;
      fromY[index] = Math.sin(angle) * distance;
      delay[index] = Math.random() * 0.42;
    }
  }

  let colours: string[] = [];
  let scale = 0;
  let frame = 0;
  let started = -1;
  let last = 0;
  let gathering = !still;
  let pointer: { x: number; y: number } | null = null;

  const paint = (now: number): boolean => {
    const step = last === 0 ? 16 : Math.min(48, Math.max(0, now - last));
    last = now;
    if (started < 0) started = now;
    const elapsed = (now - started) / GATHER_MS;
    if (gathering && elapsed >= 1) gathering = false;
    const follow = 1 - Math.exp(-step / FOLLOW_MS);
    let moving = gathering;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, 1, 1 / picture.ratio);
    runs.forEach(([start, end], colour) => {
      if (end <= start) return;
      context.beginPath();
      for (let index = start; index < end; index += 1) {
        let targetX = 0;
        let targetY = 0;
        const homeX = x[index] ?? 0;
        const homeY = y[index] ?? 0;
        if (pointer) {
          const dx = homeX - pointer.x;
          const dy = homeY - pointer.y;
          const distance = Math.hypot(dx, dy);
          if (distance < REACH && distance > 0) {
            const push = (1 - distance / REACH) ** 2 * PUSH / distance;
            targetX = dx * push;
            targetY = dy * push;
          }
        }
        const nextX = (ox[index] ?? 0) + (targetX - (ox[index] ?? 0)) * follow;
        const nextY = (oy[index] ?? 0) + (targetY - (oy[index] ?? 0)) * follow;
        ox[index] = nextX;
        oy[index] = nextY;
        if (!moving && (Math.abs(nextX - targetX) > 2e-4 || Math.abs(nextY - targetY) > 2e-4)) moving = true;
        let drawX = homeX + nextX;
        let drawY = homeY + nextY;
        let size = (radius[index] ?? 0) * FILL;
        if (gathering) {
          const local = Math.min(1, Math.max(0, (elapsed - (delay[index] ?? 0)) / (1 - 0.42)));
          const away = (1 - local) ** 3;
          drawX += (fromX[index] ?? 0) * away;
          drawY += (fromY[index] ?? 0) * away;
          size *= 0.25 + 0.75 * (1 - away);
          if (local === 0) continue;
        }
        context.moveTo(drawX + size, drawY);
        context.arc(drawX, drawY, size, 0, Math.PI * 2);
      }
      context.fillStyle = colours[colour] ?? '#000';
      context.fill();
    });
    return moving;
  };

  const tick = (now: number) => {
    frame = 0;
    if (paint(now)) frame = requestAnimationFrame(tick);
    else last = 0;
  };
  const wake = () => { if (frame === 0) frame = requestAnimationFrame(tick); };

  const refresh = () => {
    const width = canvas.clientWidth;
    if (width === 0) return;
    const pixelRatio = Math.min(3, globalThis.devicePixelRatio || 1);
    const pixelWidth = Math.round(width * pixelRatio);
    const pixelHeight = Math.round((width / picture.ratio) * pixelRatio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    scale = pixelWidth;
    const { dark, forced } = ink();
    colours = palette.map((entry) => forced ?? (dark ? liftForDark(entry) : `rgb(${entry.join(' ')})`));
    // At once, so a resize or a theme change never shows an empty frame.
    if (paint(performance.now())) wake();
  };

  const onMove = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    const box = canvas.getBoundingClientRect();
    if (box.width === 0) return;
    pointer = { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.width };
    wake();
  };
  const onLeave = () => { pointer = null; wake(); };
  if (!still) {
    canvas.addEventListener('pointermove', onMove, { passive: true });
    canvas.addEventListener('pointerleave', onLeave, { passive: true });
  }

  refresh();
  return {
    refresh,
    destroy: () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
    },
  };
}
