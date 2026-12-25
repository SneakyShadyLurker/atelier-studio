import { createSilkRenderer, type SilkRenderer } from './renderer';

export interface SilkTarget {
  /** A picture is being made: the sheet moves and its light is on. */
  awake: boolean;
  /**
   * Sampler progress, 0 to 1. Undefined without a report: the light keeps what
   * it reached, because the last report is cleared just before the finished
   * tile renders.
   */
  develop: number | undefined;
  /** The picture is there: the light comes all the way up, or holds when nothing may move. */
  done: boolean;
  /** A preview shows through. */
  sheer: boolean;
  /** Draw the sheet off the finished picture. */
  open: boolean;
}

export interface SilkScene {
  set: (target: SilkTarget) => void;
  destroy: () => void;
}

/** What a tile's silk looks like now; the tile's next scene carries on from it. */
interface Pose {
  wake: number;
  develop: number;
  sheer: number;
  origin: readonly [number, number];
  width: number;
  /** When its last scene left, by `performance.now`. */
  leftAt: number;
}

/** The cloth of one batch: its tiles are windows onto the same sheet. */
interface Sheet {
  seed: number;
  clock: number;
  tiles: Map<string, Pose>;
}

interface Scene {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D | null;
  sheet: Sheet;
  pose: Pose;
  target: SilkTarget;
  size: readonly [number, number];
  visible: boolean;
  dirty: boolean;
  /** 0 to 1 while the sheet is drawn off. */
  open: number;
  openMs: number;
  onOpened: () => void;
}

/** Time constants of the light and the cloth following their targets. */
const WAKE_MS = 1100;
const DEVELOP_MS = 900;
const SHEER_MS = 420;
/** The cloth is soft, so a large tile is drawn smaller and scaled up. */
const MAX_PIXELS = 180_000;
/** Between two frames: screens faster than 100 Hz skip some. */
const MIN_FRAME_MS = 10;
const MAX_SHEETS = 120;
/** A tile that comes back later than this (a retry, a scroll) starts from its own progress. */
const HANDOFF_MS = 1000;

const sheets = new Map<string, Sheet>();
const scenes = new Map<HTMLCanvasElement, Scene>();
let renderer: SilkRenderer | null | undefined;
let restarts = 0;
let frame = 0;
let last = 0;

const matches = (query: string): boolean => typeof matchMedia === 'function' && matchMedia(query).matches;
const isStill = (): boolean => matches('(prefers-reduced-motion: reduce)');

function hash(text: string): number {
  let value = 2166136261;
  for (let at = 0; at < text.length; at += 1) value = Math.imul(value ^ text.charCodeAt(at), 16777619);
  return (value >>> 0) / 4294967296;
}

function sheetFor(id: string): Sheet {
  const known = sheets.get(id);
  // Last used goes last, so the oldest is the one that leaves.
  if (known) sheets.delete(id);
  const sheet = known ?? { seed: hash(id) * 40, clock: hash(`${id}:clock`) * 60, tiles: new Map<string, Pose>() };
  sheets.set(id, sheet);
  if (sheets.size > MAX_SHEETS) {
    const oldest = sheets.keys().next().value;
    if (oldest !== undefined) sheets.delete(oldest);
  }
  return sheet;
}

/** The one context, made again after a loss; null once this browser has shown it cannot. */
function getRenderer(): SilkRenderer | null {
  if (renderer?.lost === true) {
    restarts += 1;
    renderer = restarts > 3 ? null : undefined;
  }
  if (renderer === undefined) renderer = createSilkRenderer();
  return renderer;
}

/** Layout position on the page. Transforms do not count: a tile may still be rising in. */
function layoutPosition(element: HTMLElement): [number, number] {
  let x = 0;
  let y = 0;
  for (let at: Element | null = element; at instanceof HTMLElement; at = at.offsetParent) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return [x, y];
}

function originOnSheet(canvas: HTMLCanvasElement): [number, number] {
  const batch = canvas.closest<HTMLElement>('[data-batch-id]');
  if (!batch) return [0, 0];
  const [x, y] = layoutPosition(canvas);
  const [left, top] = layoutPosition(batch);
  return [x - left, y - top];
}

function measure(scene: Scene): void {
  const { canvas, pose } = scene;
  const width = canvas.offsetWidth;
  const height = canvas.offsetHeight;
  if (width === 0 || height === 0) return;
  scene.size = [width, height];
  // A tile that only changed hands keeps its place, or the cloth would jump.
  if (pose.width !== width) {
    pose.origin = originOnSheet(canvas);
    pose.width = width;
  }
  const scale = Math.min(globalThis.devicePixelRatio || 1, 1.5, Math.sqrt(MAX_PIXELS / (width * height)));
  const pixelWidth = Math.max(1, Math.round(width * scale));
  const pixelHeight = Math.max(1, Math.round(height * scale));
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  scene.dirty = true;
}

function draw(scene: Scene): void {
  const { canvas, context, pose, sheet, size } = scene;
  const fades = scene.target.open && isStill();
  const drawer = context && getRenderer();
  if (!drawer) {
    // No WebGL: the stylesheet's plain sheet, which fades.
    canvas.dataset.flat = 'true';
    canvas.style.opacity = String((1 - scene.open) * (1 - 0.8 * pose.sheer));
    return;
  }
  if (size[0] === 0) return;
  scene.dirty = false;
  if (fades) canvas.style.opacity = String(1 - scene.open);
  drawer.draw(context, {
    uPixels: [canvas.width, canvas.height],
    uSize: size,
    uOrigin: pose.origin,
    uUnit: Math.min(420, Math.max(44, Math.min(size[0], size[1]) * 1.05)),
    uClock: sheet.clock,
    uSeed: sheet.seed,
    uWake: pose.wake,
    uDevelop: pose.develop,
    uSheer: pose.sheer,
    uOpen: fades ? 0 : scene.open * scene.open * (3 - 2 * scene.open),
  });
  canvas.dataset.drawn = 'true';
}

/** Moves the pose toward its target; true when that changed it, so it needs drawing. */
function follow(scene: Scene, step: number, still: boolean): boolean {
  const { pose, target } = scene;
  const ease = (value: number, goal: number, constant: number): number => {
    const next = still ? goal : value + (goal - value) * (1 - Math.exp(-step / constant));
    return Math.abs(goal - next) < 0.002 ? goal : next;
  };
  const { wake, develop, sheer } = pose;
  pose.wake = ease(pose.wake, target.awake ? 1 : 0, WAKE_MS);
  pose.develop = ease(pose.develop, target.done && !still ? 1 : target.develop ?? pose.develop, DEVELOP_MS);
  pose.sheer = ease(pose.sheer, target.sheer ? 1 : 0, SHEER_MS);
  return pose.wake !== wake || pose.develop !== develop || pose.sheer !== sheer;
}

function tick(now: number): void {
  frame = 0;
  const passed = last === 0 ? 16 : now - last;
  if (passed < MIN_FRAME_MS) {
    request();
    return;
  }
  last = now;
  const step = Math.min(50, passed);
  const still = isStill();
  const pace = new Map<Sheet, number>();
  for (const { sheet, pose, visible } of scenes.values()) {
    if (visible) pace.set(sheet, Math.max(pace.get(sheet) ?? 0, pose.wake));
  }
  if (!still) for (const [sheet, wake] of pace) sheet.clock += step / 1000 * wake;

  let moving = false;
  for (const scene of [...scenes.values()]) {
    if (scene.target.open) {
      scene.open = Math.min(1, scene.open + step / scene.openMs);
      moving = true;
    }
    // The plain sheet shows neither light nor folds, so it has nothing to ease.
    const following = follow(scene, step, still || renderer === null || scene.context === null);
    const alive = renderer !== null && scene.context !== null && !still && scene.pose.wake > 0;
    if (scene.visible && (following || alive || scene.dirty || scene.target.open)) {
      draw(scene);
      moving ||= following || alive;
    }
    if (scene.open >= 1) {
      scenes.delete(scene.canvas);
      scene.onOpened();
    }
  }
  if (moving) request();
  else last = 0;
}

function request(): void {
  if (frame === 0 && scenes.size > 0) frame = requestAnimationFrame(tick);
}

function redrawAll(): void {
  for (const scene of scenes.values()) scene.dirty = true;
  request();
}

let sizes: ResizeObserver | null = null;
let views: IntersectionObserver | null = null;

/** One observer of each kind for every tile, set up with the first. */
function observe(canvas: HTMLCanvasElement): void {
  if (!sizes && typeof ResizeObserver !== 'undefined') {
    sizes = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const scene = scenes.get(target as HTMLCanvasElement);
        if (!scene || (scene.size[0] === scene.canvas.offsetWidth && scene.size[1] === scene.canvas.offsetHeight)) continue;
        measure(scene);
        // Setting a canvas size clears it, so it is drawn before the next paint.
        draw(scene);
      }
    });
    // The theme is an attribute on <html> (hooks/useTheme).
    new MutationObserver(() => {
      renderer?.readColours();
      redrawAll();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (typeof matchMedia === 'function') matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', redrawAll);
  }
  if (!views && typeof IntersectionObserver !== 'undefined') {
    views = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const scene = scenes.get(target as HTMLCanvasElement);
        if (!scene) continue;
        // What changed while it was away has not been drawn.
        if (isIntersecting && !scene.visible) scene.dirty = true;
        scene.visible = isIntersecting;
      }
      request();
    });
  }
  sizes?.observe(canvas);
  views?.observe(canvas);
}

/** A CSS time as milliseconds; a build may write 1400ms as 1.4s. */
export function toMs(time: string, fallback: number): number {
  const value = Number.parseFloat(time);
  if (Number.isNaN(value)) return fallback;
  return Math.max(1, time.trim().endsWith('ms') ? value : value * 1000);
}

interface SilkOptions {
  /** Batch id: the same id is the same sheet. */
  sheet: string;
  /** Tile id: a later scene for the same tile carries on where this one stood. */
  tile?: string | undefined;
  onOpened: () => void;
}

/** Hangs silk on a canvas. The first `set` draws at once, so no frame is ever empty. */
export function hangSilk(canvas: HTMLCanvasElement, { sheet: sheetId, tile, onOpened }: SilkOptions): SilkScene {
  const sheet = sheetFor(sheetId);
  const known = tile === undefined ? undefined : sheet.tiles.get(tile);
  let fresh = known === undefined || performance.now() - known.leftAt > HANDOFF_MS;
  const pose: Pose = known ?? { wake: 0, develop: 0, sheer: 0, origin: [0, 0], width: 0, leftAt: 0 };
  if (tile !== undefined) sheet.tiles.set(tile, pose);
  const scene: Scene = {
    canvas,
    context: canvas.getContext('2d'),
    sheet,
    pose,
    target: { awake: false, develop: undefined, done: false, sheer: false, open: false },
    size: [0, 0],
    visible: true,
    dirty: true,
    open: 0,
    openMs: 1,
    onOpened,
  };
  let hung = false;
  return {
    set: (target) => {
      if (target.open && !scene.target.open) scene.openMs = toMs(getComputedStyle(canvas).getPropertyValue('--dur-unveil'), 1400);
      if (!target.open) scene.open = 0;
      scene.target = target;
      if (fresh) {
        // The light always comes up; what has already happened is not replayed.
        pose.develop = target.develop ?? 0;
        pose.sheer = target.sheer ? 1 : 0;
        fresh = false;
      }
      if (!hung) {
        hung = true;
        scenes.set(canvas, scene);
        measure(scene);
        if (isStill()) follow(scene, 0, true);
        draw(scene);
        observe(canvas);
      }
      request();
    },
    destroy: () => {
      pose.leftAt = performance.now();
      scenes.delete(canvas);
      sizes?.unobserve(canvas);
      views?.unobserve(canvas);
    },
  };
}
