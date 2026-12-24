import { clamp, planAt, tapTarget, WINDOW_BUFFER, WINDOW_SIZE, windowStart, type SlitBox, type StripItem, type Viewport } from './plan';

export interface Position {
  tileId: string;
  /** Signed distance from the nearest picture, in pictures. */
  fraction: number;
}

interface Listener {
  window?: (start: number, end: number, items: readonly StripItem[]) => void;
  nearStart?: (near: boolean) => void;
  front?: (id: string) => void;
  settled?: (id: string) => void;
}

const snap = (value: number) => value * value * (3 - 2 * value);

export class StripDriver {
  private indices = new Map<string, number>();
  private nodes = new Map<string, HTMLElement>();
  private toolbar: HTMLElement | null = null;
  private plans = new Map<number, SlitBox[]>();
  private start = -1;
  private current: Position | null = null;
  private target: string | null = null;
  private drag: { x: number; time: number } | null = null;
  private speed = 0;
  private wheelUntil = 0;
  private lastTick = 0;
  private previous: string | null = null;
  private anchor: { id: string; fraction: number; dx: number } | null = null;
  private deferred: readonly StripItem[] | null = null;
  private deferredTarget: string | null = null;
  private frame = 0;
  private dirty = true;
  private resting = false;
  reducedMotion = false;
  private placed: ((box: SlitBox) => void) | null = null;

  constructor(
    private items: readonly StripItem[],
    private view: Viewport,
    focusId: string,
    private listener: Listener = {},
  ) {
    this.index();
    this.move(this.indices.get(focusId) ?? 0);
  }

  get position(): Readonly<Position> | null { return this.current; }
  get atRest() { return this.resting; }
  get visibleItems() { return this.items.slice(this.start, this.start + WINDOW_SIZE); }
  get nearStart() { return this.items[0]?.boundary === 'older' && this.location() <= 12; }

  setReducedMotion(reduced: boolean) {
    this.reducedMotion = reduced;
  }

  edge(which: 'Home' | 'End') {
    return this.items.at(which === 'Home' ? 0 : -1)?.tileId;
  }

  private index() {
    this.indices.clear();
    this.items.forEach((item, index) => this.indices.set(item.tileId, index));
    this.plans.clear();
    this.start = -1;
    this.announcedStart = -1;
  }

  private location() {
    const p = this.current;
    return p ? (this.indices.get(p.tileId) ?? 0) + p.fraction : 0;
  }

  private move(value: number) {
    const next = clamp(value, 0, this.items.length - 1);
    const index = Math.round(next);
    const item = this.items[index];
    this.current = item ? { tileId: item.tileId, fraction: next - index } : null;
    this.dirty = true;
  }

  /** Mount/unmount is owned by React. Style writes never read layout. */
  register(tileId: string, node: HTMLElement | null) {
    if (!node) this.nodes.delete(tileId);
    else {
      this.nodes.set(tileId, node);
      this.dirty = true;
    }
  }

  /** Told where the front picture stands, once it stands. */
  watchFront(placed: ((box: SlitBox) => void) | null) {
    this.placed = placed;
  }

  registerToolbar(node: HTMLElement | null) {
    this.toolbar = node;
    if (node) this.dirty = true;
  }

  resize(view: Viewport) {
    if (view.width === this.view.width && view.height === this.view.height && view.touch === this.view.touch) return;
    this.view = view;
    this.plans.clear();
    this.anchor = null;
    this.dirty = true;
    this.paint();
  }

  replace(items: readonly StripItem[]) {
    const before = this.frontBox();
    const old = this.current;
    const oldItems = this.items;
    const oldIndex = Math.round(this.location());
    // If an arrival would split the two pictures currently under the
    // finger, admit it on settle. Never defer a deletion or a scope swap.
    this.deferred = null;
    const neighbour = old && oldItems[oldIndex + Math.sign(old.fraction)];
    if (old && old.fraction !== 0 && neighbour) {
      const i = items.findIndex(item => item.tileId === old.tileId);
      const j = items.findIndex(item => item.tileId === neighbour.tileId);
      if (i >= 0 && j >= 0 && (j - i) * Math.sign(old.fraction) > 1) {
        this.deferred = items;
        items = items.filter((_, n) => n <= Math.min(i, j) || n >= Math.max(i, j));
      }
    }
    this.items = items;
    this.index();
    const index = old && this.indices.get(old.tileId);
    this.anchor = null;
    if (old && index != null) {
      // Preserve the fraction verbatim. Round-tripping through a new absolute
      // index loses precision every time an older page arrives.
      this.current = { ...old, fraction: clamp(old.fraction, index === 0 ? 0 : -1, index === items.length - 1 ? 0 : 1) };
      this.dirty = true;
      const after = this.frontBox();
      // Near either end a changed row length can change the margin clamp.
      // Let the reader's next deliberate step release the pixel correction.
      if (before && after && before.x !== after.x) {
        this.anchor = { id: old.tileId, fraction: old.fraction, dx: before.x - after.x };
      }
    } else {
      // Prefer a surviving picture over the draft or the older-page cell.
      const survives = (item: StripItem) => !item.boundary && this.indices.has(item.tileId);
      const successor = oldItems.slice(oldIndex + 1).find(survives)
        ?? oldItems.slice(0, oldIndex).findLast(survives)
        ?? items.find(item => !item.boundary)
        ?? items.find(item => item.boundary === 'draft');
      this.jump(successor?.tileId ?? items[0]?.tileId ?? '');
      return;
    }
    if (this.target && !this.indices.has(this.target)) this.target = null;
    this.paint();
    if (!this.resting) this.schedule();
  }

  private geometry(index: number, offset: number) {
    if (offset) return planAt(this.items, index, this.view, this.start, offset);
    let boxes = this.plans.get(index);
    if (!boxes) {
      boxes = planAt(this.items, index, this.view, this.start);
      this.plans.set(index, boxes);
    }
    return boxes;
  }

  private tween() {
    const value = this.location();
    const center = Math.round(value);
    const maxStart = this.items.length - WINDOW_SIZE;
    if (this.start < 0 || (this.start > 0 && center < this.start + WINDOW_BUFFER)
        || (this.start < maxStart && center >= this.start + WINDOW_SIZE - WINDOW_BUFFER)) {
      this.start = windowStart(center, this.items.length);
      this.plans.clear();
    }
    const fraction = this.current?.fraction ?? 0;
    const t = snap(Math.abs(fraction));
    let offset = 0;
    if (this.anchor) {
      const origin = (this.indices.get(this.anchor.id) ?? 0) + this.anchor.fraction;
      const distance = Math.abs(value - origin);
      if (distance >= 1) this.anchor = null;
      else offset = this.anchor.dx * (1 - snap(distance));
    }
    const from = this.geometry(center, offset);
    const to = fraction ? this.geometry(center + Math.sign(fraction), offset) : from;
    return { from, to, t, center };
  }

  frontBox(): SlitBox | null {
    if (!this.current) return null;
    const { from, to, t, center } = this.tween();
    const a = from[center - this.start];
    const b = to[center - this.start];
    return a && b ? {
      tileId: a.tileId, x: a.x + (b.x - a.x) * t,
      width: a.width + (b.width - a.width) * t, height: a.height + (b.height - a.height) * t,
    } : null;
  }

  private announcedStart = -1;
  private announcedCount = 0;
  private announcedNear = false;
  paint() {
    if (!this.dirty) return;
    this.dirty = false;
    const { from, to, t, center } = this.tween();
    const near = this.nearStart;
    if (near !== this.announcedNear) {
      this.announcedNear = near;
      this.listener.nearStart?.(near);
    }
    if (this.announcedStart !== this.start || this.announcedCount !== from.length) {
      this.announcedCount = from.length;
      this.announcedStart = this.start;
      // An incoming picture can be deferred between two neighbours under
      // the finger. Only the driver knows the exact identities in that gap.
      this.listener.window?.(this.start, this.start + from.length, this.visibleItems);
    }
    const front = this.items[center];
    for (let i = 0; i < from.length; i++) {
      const a = from[i];
      const b = to[i];
      if (!a || !b) continue;
      const node = this.nodes.get(a.tileId);
      if (!node) continue;
      const x = a.x + (b.x - a.x) * t;
      const width = a.width + (b.width - a.width) * t;
      const height = a.height + (b.height - a.height) * t;
      node.style.transform = `translate(${x}px,${this.view.height - height}px)`;
      node.style.width = `${width}px`;
      node.style.height = `${height}px`;
      node.toggleAttribute('data-open', this.items[this.start + i]?.batchId === front?.batchId);
      node.toggleAttribute('data-front', a.tileId === front?.tileId);
      if (this.toolbar?.dataset.actionsFor === a.tileId) {
        this.toolbar.style.setProperty('--picture-center', `${x + width / 2}px`);
        this.toolbar.style.setProperty('--strip-width', `${this.view.width}px`);
      }
    }
    if (front && this.previous !== front.tileId) this.listener.front?.(front.tileId);
    this.previous = front?.tileId ?? null;
    if (this.resting) this.place();
  }

  private place() {
    const box = this.frontBox();
    if (box) this.placed?.(box);
  }

  private schedule() {
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (time: number) => {
    this.frame = 0;
    const frames = this.lastTick ? clamp((time - this.lastTick) / (1000 / 60), 0, 3) : 1;
    this.lastTick = time;
    if (!this.drag && time >= this.wheelUntil) {
      if (this.reducedMotion) this.speed = 0;
      if (Math.abs(this.speed) > 0.02) {
        const before = this.location();
        this.move(before + this.speed * frames);
        this.speed *= 0.9 ** frames;
        if (this.location() === before) this.speed = 0;
      } else {
        this.speed = 0;
        const target = this.target == null ? undefined : this.indices.get(this.target);
        const goal = target ?? Math.round(this.location());
        const delta = goal - this.location();
        if (Math.abs(delta) < 0.002 || this.reducedMotion) {
          this.move(goal);
          this.target = null;
          this.finish();
          return;
        }
        this.move(this.location() + delta * (1 - 0.78 ** frames));
      }
    }
    this.paint();
    if (!this.drag) this.schedule();
  };

  private finish() {
    this.lastTick = 0;
    this.resting = true;
    const next = this.deferredTarget;
    this.deferredTarget = null;
    if (this.deferred) this.replace(this.deferred);
    if (next && this.indices.has(next)) {
      this.seek(next);
      return;
    }
    this.paint();
    this.place();
    if (this.current) this.listener.settled?.(this.current.tileId);
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = this.speed = this.lastTick = this.wheelUntil = 0;
    this.target = this.deferredTarget = this.drag = null;
  }

  jump(tileId: string) {
    this.stop();
    this.anchor = null;
    if (this.deferred) {
      this.items = this.deferred;
      this.deferred = null;
      this.index();
    }
    this.move(this.indices.get(tileId) ?? 0);
    this.finish();
  }

  seek(tileId: string) {
    // An arrival between the two pictures in a glide has no index yet.
    // Finish that interpolation, then follow the latest such request.
    if (!this.indices.has(tileId)) {
      if (this.deferred?.some(item => item.tileId === tileId)) this.deferredTarget = tileId;
      return;
    }
    this.stop();
    this.target = tileId;
    this.resting = false;
    this.schedule();
  }

  step(direction: number) {
    const index = this.target ? this.indices.get(this.target) : Math.round(this.location());
    const next = this.items[clamp((index ?? 0) + direction, 0, this.items.length - 1)];
    if (next) this.seek(next.tileId);
  }

  tap(pointerType: string, x: number, hitId: string | null) {
    const box = this.frontBox();
    if (!box) return undefined;
    const target = tapTarget(pointerType, x, box, hitId);
    if (typeof target === 'number') this.step(target);
    else if (target === box.tileId) return target;
    else if (target) this.seek(target);
    return undefined;
  }

  begin(x: number, time: number) {
    this.stop();
    this.resting = false;
    this.drag = { x, time };
  }

  dragTo(x: number, time: number) {
    if (!this.drag) return;
    const delta = (this.drag.x - x) / (this.view.width < 480 ? 110 : 170);
    const elapsed = Math.max(1, time - this.drag.time);
    this.speed = clamp(0.6 * this.speed + 0.4 * delta * (1000 / 60) / elapsed, -0.6, 0.6);
    this.drag = { x, time };
    this.move(this.location() + delta);
    this.schedule();
  }

  release(time: number, cancelled = false) {
    if (!this.drag) return;
    if (cancelled || time - this.drag.time > 80) this.speed = 0;
    this.drag = null;
    this.schedule();
  }

  wheel(delta: number, time: number) {
    if (this.drag) return;
    this.target = this.deferredTarget = null;
    this.speed = 0;
    this.resting = false;
    this.wheelUntil = time + 140;
    this.move(this.location() + delta / 180);
    this.schedule();
  }
}
