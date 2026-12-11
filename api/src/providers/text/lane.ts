/**
 * Process-wide per-provider request lane for text generation calls.
 *
 * State is keyed by provider id so it survives `providers/text/registry.ts`
 * rebuilding per-model providers after an admin config edit. No timers or
 * polling: waiters wake strictly on release, abort, or a cap change.
 */

import { abortReason } from '../../lifecycle/abort';

export type TextLaneClass = 'interactive' | 'background';

export interface TextLaneTicket {
  /** Milliseconds spent waiting for a slot (0 when granted immediately). */
  readonly queuedMs: number;
  /** Idempotent: releases the held slot and wakes the next eligible waiters. */
  release(): void;
}

interface Waiter {
  readonly cls: TextLaneClass;
  readonly enqueuedAt: number;
  readonly signal: AbortSignal;
  readonly onAbort: () => void;
  readonly resolve: (ticket: TextLaneTicket) => void;
  readonly reject: (reason: unknown) => void;
  settled: boolean;
}

interface ProviderLane {
  cap: number | null;
  capRevision: number;
  activeInteractive: number;
  activeBackground: number;
  readonly interactiveWaiters: Waiter[];
  readonly backgroundWaiters: Waiter[];
  lastReleasedAt: number | null;
}

const lanes = new Map<string, ProviderLane>();
let clock: () => number = Date.now;

/** Test hook: override the lane clock for deterministic timings. Null restores `Date.now`. */
export function setTextLaneClockForTests(fn: (() => number) | null): void {
  clock = fn ?? Date.now;
}

/** Test hook: clear every provider lane and restore the default clock. */
export function resetTextLanesForTests(): void {
  lanes.clear();
  clock = Date.now;
}

function getOrCreateLane(providerId: string, cap: number | null, capRevision: number): ProviderLane {
  const existing = lanes.get(providerId);
  if (existing !== undefined) return existing;
  const created: ProviderLane = {
    cap,
    capRevision,
    activeInteractive: 0,
    activeBackground: 0,
    interactiveWaiters: [],
    backgroundWaiters: [],
    lastReleasedAt: null,
  };
  lanes.set(providerId, created);
  return created;
}

function activeCount(lane: ProviderLane): number {
  return lane.activeInteractive + lane.activeBackground;
}

function canStartInteractive(lane: ProviderLane): boolean {
  return lane.cap === null || activeCount(lane) < lane.cap;
}

function canStartBackground(lane: ProviderLane): boolean {
  if (lane.interactiveWaiters.length > 0) return false;
  const maxBackground = textLaneBackgroundSlots(lane.cap);
  if (lane.cap === null || maxBackground === null) return true;
  return activeCount(lane) < lane.cap && lane.activeBackground < maxBackground;
}

function makeTicket(lane: ProviderLane, cls: TextLaneClass, queuedMs: number): TextLaneTicket {
  let released = false;
  return {
    queuedMs,
    release() {
      if (released) return;
      released = true;
      if (cls === 'interactive') lane.activeInteractive -= 1;
      else lane.activeBackground -= 1;
      lane.lastReleasedAt = clock();
      drain(lane);
    },
  };
}

function grantWaiter(lane: ProviderLane, waiter: Waiter): void {
  if (waiter.settled) return;
  waiter.settled = true;
  waiter.signal.removeEventListener('abort', waiter.onAbort);
  if (waiter.cls === 'interactive') lane.activeInteractive += 1;
  else lane.activeBackground += 1;
  const queuedMs = Math.max(0, clock() - waiter.enqueuedAt);
  waiter.resolve(makeTicket(lane, waiter.cls, queuedMs));
}

function drain(lane: ProviderLane): void {
  while (lane.interactiveWaiters.length > 0 && canStartInteractive(lane)) {
    const next = lane.interactiveWaiters.shift();
    if (next !== undefined) grantWaiter(lane, next);
  }
  while (lane.backgroundWaiters.length > 0 && canStartBackground(lane)) {
    const next = lane.backgroundWaiters.shift();
    if (next !== undefined) grantWaiter(lane, next);
  }
}

function normalizeCap(cap: number | null): number | null {
  return cap === null ? null : Math.max(1, Math.floor(cap));
}

/**
 * Maximum concurrent background calls allowed for a provider's concurrency cap.
 *
 * Returns `null` when the provider has no limit, otherwise `Math.max(1, cap - 1)`
 * on the normalised cap (leaving one slot free for interactive calls when cap >= 2).
 */
export function textLaneBackgroundSlots(cap: number | null): number | null {
  const normalizedCap = normalizeCap(cap);
  return normalizedCap === null ? null : Math.max(1, normalizedCap - 1);
}

function applyCap(lane: ProviderLane, normalizedCap: number | null, capRevision: number): void {
  if (capRevision >= lane.capRevision) {
    lane.capRevision = capRevision;
    if (lane.cap !== normalizedCap) {
      lane.cap = normalizedCap;
      drain(lane);
    }
  }
}

function removeWaiter(queue: Waiter[], waiter: Waiter): void {
  const index = queue.indexOf(waiter);
  if (index >= 0) queue.splice(index, 1);
}

/**
 * Sets or updates the active concurrency limit of a provider lane.
 *
 * Creates the lane at the given cap and revision when `providerId` has none
 * yet, so a provider object built before an edit cannot create it with an
 * older limit afterwards. Applies the same revision and cap rules as
 * `acquireTextLane`, draining waiters when the cap changes, and never
 * interrupts calls already running.
 */
export function setTextLaneCap(
  providerId: string,
  cap: number | null,
  capRevision: number,
): void {
  const normalizedCap = normalizeCap(cap);
  const lane = getOrCreateLane(providerId, normalizedCap, capRevision);
  applyCap(lane, normalizedCap, capRevision);
}

/**
 * Acquires one generation slot for `providerId`.
 *
 * `cap` updates the provider's active concurrency limit when `capRevision` is
 * at least the revision that set the current cap, re-evaluating waiters when
 * the cap changed before deciding whether this call starts immediately or
 * queues. Calls with a lower `capRevision` leave the cap unchanged.
 * `cap === null` grants at once while still tracking active state for
 * `textLaneIdleMs`.
 */
export function acquireTextLane(
  providerId: string,
  cap: number | null,
  cls: TextLaneClass,
  signal: AbortSignal,
  capRevision: number,
): Promise<TextLaneTicket> {
  if (signal.aborted) {
    return Promise.reject(abortReason(signal));
  }
  const normalizedCap = normalizeCap(cap);
  const lane = getOrCreateLane(providerId, normalizedCap, capRevision);
  applyCap(lane, normalizedCap, capRevision);

  const eligible = cls === 'interactive'
    ? lane.interactiveWaiters.length === 0 && canStartInteractive(lane)
    : lane.backgroundWaiters.length === 0 && canStartBackground(lane);

  if (eligible) {
    if (cls === 'interactive') lane.activeInteractive += 1;
    else lane.activeBackground += 1;
    return Promise.resolve(makeTicket(lane, cls, 0));
  }

  const enqueuedAt = clock();
  return new Promise<TextLaneTicket>((resolve, reject) => {
    const queue = cls === 'interactive' ? lane.interactiveWaiters : lane.backgroundWaiters;
    const waiter: Waiter = {
      cls,
      enqueuedAt,
      signal,
      onAbort: () => {
        if (waiter.settled) return;
        waiter.settled = true;
        removeWaiter(queue, waiter);
        drain(lane);
        reject(abortReason(signal));
      },
      resolve,
      reject,
      settled: false,
    };
    queue.push(waiter);
    signal.addEventListener('abort', waiter.onAbort, { once: true });
  });
}

/**
 * Milliseconds since the provider's last generation slot was released.
 *
 * Returns `0` while any call of that provider is active or waiting, and
 * `Number.POSITIVE_INFINITY` when the provider has had no call in this process.
 */
export function textLaneIdleMs(providerId: string, now = clock()): number {
  const lane = lanes.get(providerId);
  if (lane === undefined) return Number.POSITIVE_INFINITY;
  if (
    lane.activeInteractive > 0
    || lane.activeBackground > 0
    || lane.interactiveWaiters.length > 0
    || lane.backgroundWaiters.length > 0
  ) {
    return 0;
  }
  if (lane.lastReleasedAt === null) return Number.POSITIVE_INFINITY;
  return Math.max(0, now - lane.lastReleasedAt);
}
