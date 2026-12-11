import { afterEach, describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import {
  acquireTextLane,
  resetTextLanesForTests,
  setTextLaneCap,
  setTextLaneClockForTests,
  textLaneBackgroundSlots,
  textLaneIdleMs,
  type TextLaneClass,
  type TextLaneTicket,
} from './lane';

afterEach(() => {
  resetTextLanesForTests();
});

const flushMicrotasks = async (rounds = 4): Promise<void> => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

describe('text provider request lane', () => {
  test('textLaneBackgroundSlots returns null for no limit and max(1, cap - 1) on the normalised cap', () => {
    expect(textLaneBackgroundSlots(null)).toBeNull();
    expect(textLaneBackgroundSlots(1)).toBe(1);
    expect(textLaneBackgroundSlots(2)).toBe(1);
    expect(textLaneBackgroundSlots(3)).toBe(2);
    expect(textLaneBackgroundSlots(3.9)).toBe(2);
    expect(textLaneBackgroundSlots(2.7)).toBe(1);
    expect(textLaneBackgroundSlots(0.5)).toBe(1);
  });

  test('never exceeds cap and serves waiting interactive calls before earlier-queued background calls', async () => {
    let now = 1_000;
    setTextLaneClockForTests(() => now);
    const sig = new AbortController().signal;

    // Cap 1: hold the only slot with an interactive call.
    const holder = await acquireTextLane('p1', 1, 'interactive', sig, 1);
    expect(holder.queuedMs).toBe(0);

    const order: string[] = [];
    now = 1_100;
    const bg1 = acquireTextLane('p1', 1, 'background', sig, 1).then((t) => { order.push('bg1'); return t; });
    now = 1_200;
    const bg2 = acquireTextLane('p1', 1, 'background', sig, 1).then((t) => { order.push('bg2'); return t; });
    now = 1_300;
    const int1 = acquireTextLane('p1', 1, 'interactive', sig, 1).then((t) => { order.push('int1'); return t; });
    now = 1_400;
    const int2 = acquireTextLane('p1', 1, 'interactive', sig, 1).then((t) => { order.push('int2'); return t; });

    await flushMicrotasks();
    expect(order).toEqual([]);

    // Releasing holder serves int1 first, then int2 (FIFO), then bg1, then bg2 (FIFO).
    now = 1_500;
    holder.release();
    const tInt1 = await int1;
    expect(tInt1.queuedMs).toBe(200);
    await flushMicrotasks();
    expect(order).toEqual(['int1']);

    now = 1_650;
    tInt1.release();
    const tInt2 = await int2;
    expect(tInt2.queuedMs).toBe(250);
    await flushMicrotasks();
    expect(order).toEqual(['int1', 'int2']);

    now = 1_800;
    tInt2.release();
    const tBg1 = await bg1;
    expect(tBg1.queuedMs).toBe(700);
    await flushMicrotasks();
    expect(order).toEqual(['int1', 'int2', 'bg1']);

    now = 2_000;
    tBg1.release();
    const tBg2 = await bg2;
    expect(tBg2.queuedMs).toBe(800);
    expect(order).toEqual(['int1', 'int2', 'bg1', 'bg2']);
    tBg2.release();
  });

  test('limits background calls to max(1, cap - 1) and keeps one slot free for interactive when cap >= 2', async () => {
    const sig = new AbortController().signal;

    // cap = 2 => maxBackground = 1, interactive can still take slot 2.
    const bg1 = await acquireTextLane('p2', 2, 'background', sig, 1);
    let bg2Granted = false;
    const bg2Promise = acquireTextLane('p2', 2, 'background', sig, 1).then((t) => {
      bg2Granted = true;
      return t;
    });
    await flushMicrotasks();
    expect(bg2Granted).toBe(false);

    // Interactive starts immediately in the reserved slot while bg2 still waits.
    const int1 = await acquireTextLane('p2', 2, 'interactive', sig, 1);
    expect(int1.queuedMs).toBe(0);
    expect(bg2Granted).toBe(false);

    // Releasing interactive still leaves bg1 holding the 1 background slot, so bg2 waits.
    int1.release();
    await flushMicrotasks();
    expect(bg2Granted).toBe(false);

    // Releasing bg1 frees the background slot and wakes bg2.
    bg1.release();
    const bg2 = await bg2Promise;
    expect(bg2Granted).toBe(true);
    bg2.release();

    // cap = 3 => maxBackground = 2, third background waits while interactive still enters.
    const b1 = await acquireTextLane('p3', 3, 'background', sig, 1);
    const b2 = await acquireTextLane('p3', 3, 'background', sig, 1);
    let b3Granted = false;
    const b3Promise = acquireTextLane('p3', 3, 'background', sig, 1).then((t) => {
      b3Granted = true;
      return t;
    });
    await flushMicrotasks();
    expect(b3Granted).toBe(false);

    const i1 = await acquireTextLane('p3', 3, 'interactive', sig, 1);
    expect(i1.queuedMs).toBe(0);
    expect(b3Granted).toBe(false);

    i1.release();
    b1.release();
    const b3 = await b3Promise;
    expect(b3Granted).toBe(true);
    b2.release();
    b3.release();
  });

  test('cap 1 allows a single background call when idle', async () => {
    const sig = new AbortController().signal;
    const bg = await acquireTextLane('p-cap1', 1, 'background', sig, 1);
    expect(bg.queuedMs).toBe(0);
    let nextGranted = false;
    const nextPromise = acquireTextLane('p-cap1', 1, 'interactive', sig, 1).then((t) => {
      nextGranted = true;
      return t;
    });
    await flushMicrotasks();
    expect(nextGranted).toBe(false);
    bg.release();
    const next = await nextPromise;
    expect(nextGranted).toBe(true);
    next.release();
  });

  test('cap null grants at once while still tracking active calls for textLaneIdleMs', async () => {
    let now = 5_000;
    setTextLaneClockForTests(() => now);
    const sig = new AbortController().signal;

    expect(textLaneIdleMs('p-null')).toBe(Number.POSITIVE_INFINITY);

    const t1 = await acquireTextLane('p-null', null, 'background', sig, 1);
    const t2 = await acquireTextLane('p-null', null, 'background', sig, 1);
    const t3 = await acquireTextLane('p-null', null, 'interactive', sig, 1);
    expect([t1.queuedMs, t2.queuedMs, t3.queuedMs]).toEqual([0, 0, 0]);
    expect(textLaneIdleMs('p-null')).toBe(0);

    now = 5_500;
    t1.release();
    t2.release();
    expect(textLaneIdleMs('p-null')).toBe(0);

    now = 6_000;
    t3.release();
    expect(textLaneIdleMs('p-null')).toBe(0);
    now = 6_750;
    expect(textLaneIdleMs('p-null')).toBe(750);
    expect(textLaneIdleMs('p-null', 7_000)).toBe(1_000);
  });

  test('abort while waiting rejects with signal.reason, leaks no slot, and still serves later waiters', async () => {
    const sig = new AbortController().signal;
    const holder = await acquireTextLane('p-abort', 1, 'interactive', sig, 1);

    // Already-aborted signal rejects at once.
    const alreadyAborted = new AbortController();
    const alreadyReason = new Error('already gone');
    alreadyAborted.abort(alreadyReason);
    const alreadyErr = await acquireTextLane('p-abort', 1, 'interactive', alreadyAborted.signal, 1).catch((e: unknown) => e);
    expect(alreadyErr).toBe(alreadyReason);

    const ac = new AbortController();
    const waitReason = new Error('wait cancelled');
    const abortedWait = acquireTextLane('p-abort', 1, 'interactive', ac.signal, 1);
    const laterWait = acquireTextLane('p-abort', 1, 'interactive', sig, 1);

    ac.abort(waitReason);
    const waitErr = await abortedWait.catch((e: unknown) => e);
    expect(waitErr).toBe(waitReason);

    holder.release();
    const laterTicket = await laterWait;
    laterTicket.release();
    expect(textLaneIdleMs('p-abort')).toBeGreaterThanOrEqual(0);
  });

  test('release is idempotent and does not double-wake or corrupt active counts', async () => {
    const sig = new AbortController().signal;
    const t1 = await acquireTextLane('p-idem', 1, 'interactive', sig, 1);
    const t2Promise = acquireTextLane('p-idem', 1, 'interactive', sig, 1);
    let t3Granted = false;
    const t3Promise = acquireTextLane('p-idem', 1, 'interactive', sig, 1).then((t) => {
      t3Granted = true;
      return t;
    });

    t1.release();
    t1.release();
    t1.release();

    const t2 = await t2Promise;
    await flushMicrotasks();
    expect(t3Granted).toBe(false);

    t2.release();
    const t3 = await t3Promise;
    expect(t3Granted).toBe(true);
    t3.release();
  });

  test('raising and lowering cap while calls wait re-evaluates waiters in priority and FIFO order', async () => {
    const sig = new AbortController().signal;
    const h1 = await acquireTextLane('p-resize', 1, 'interactive', sig, 1);
    const order: string[] = [];
    const w1 = acquireTextLane('p-resize', 1, 'interactive', sig, 1).then((t) => { order.push('w1'); return t; });
    const w2 = acquireTextLane('p-resize', 1, 'interactive', sig, 1).then((t) => { order.push('w2'); return t; });
    await flushMicrotasks();
    expect(order).toEqual([]);

    // Raising cap to 2 wakes w1 before the arriving w3 (FIFO preserved).
    const w3 = acquireTextLane('p-resize', 2, 'interactive', sig, 2).then((t) => { order.push('w3'); return t; });
    const t1 = await w1;
    await flushMicrotasks();
    expect(order).toEqual(['w1']);

    // Lowering cap back to 1 while 2 calls are active holds new arrivals until active drops to 0.
    const w4 = acquireTextLane('p-resize', 1, 'interactive', sig, 3).then((t) => { order.push('w4'); return t; });
    h1.release();
    await flushMicrotasks();
    // Still 1 active (t1), so at cap 1 nothing wakes yet.
    expect(order).toEqual(['w1']);

    t1.release();
    const t2 = await w2;
    await flushMicrotasks();
    expect(order).toEqual(['w1', 'w2']);

    // Raising cap to null drains every remaining waiter at once.
    const t5 = await acquireTextLane('p-resize', null, 'background', sig, 4);
    const [t3, t4] = await Promise.all([w3, w4]);
    expect(order).toEqual(['w1', 'w2', 'w3', 'w4']);
    t2.release();
    t3.release();
    t4.release();
    t5.release();
  });

  test('an older revision cannot raise a cap while calls are active or waiting, while a newer revision changes the cap and wakes waiters', async () => {
    const sig = new AbortController().signal;
    // Newer revision puts cap 1 in force.
    const h1 = await acquireTextLane('p-rev', 1, 'interactive', sig, 2);
    const order: string[] = [];

    // A second call from an older revision with cap 4 must wait instead of raising the cap.
    const oldCap4 = acquireTextLane('p-rev', 4, 'interactive', sig, 1).then((t) => { order.push('oldCap4'); return t; });
    await flushMicrotasks();
    expect(order).toEqual([]);

    // Another older-revision call (even with cap null) while calls are active and waiting also leaves cap 1 intact.
    const oldNull = acquireTextLane('p-rev', null, 'background', sig, 1).then((t) => { order.push('oldNull'); return t; });
    await flushMicrotasks();
    expect(order).toEqual([]);

    // A call from a newer revision raising cap to 2 updates the cap and wakes the waiting call (FIFO).
    const newCap2 = acquireTextLane('p-rev', 2, 'interactive', sig, 3).then((t) => { order.push('newCap2'); return t; });
    const tOldCap4 = await oldCap4;
    await flushMicrotasks();
    expect(order).toEqual(['oldCap4']);

    h1.release();
    const tNewCap2 = await newCap2;
    await flushMicrotasks();
    expect(order).toEqual(['oldCap4', 'newCap2']);

    tOldCap4.release();
    tNewCap2.release();
    const tOldNull = await oldNull;
    expect(order).toEqual(['oldCap4', 'newCap2', 'oldNull']);
    tOldNull.release();

    // An older revision with a lower cap also cannot tighten a newer revision's cap.
    const rev4 = await acquireTextLane('p-rev', 2, 'interactive', sig, 4);
    const staleLower = await acquireTextLane('p-rev', 1, 'interactive', sig, 3);
    expect(staleLower.queuedMs).toBe(0);
    rev4.release();
    staleLower.release();
  });

  test('setTextLaneCap lowers an active lane cap at once, stops starts until active falls below it, and blocks older revisions from raising it', async () => {
    const sig = new AbortController().signal;
    const order: string[] = [];

    // Cap 3 at revision 1: maxBackground is 2, so two background calls run and two wait.
    const b1 = await acquireTextLane('p-set-cap', 3, 'background', sig, 1);
    const b2 = await acquireTextLane('p-set-cap', 3, 'background', sig, 1);
    const b3 = acquireTextLane('p-set-cap', 3, 'background', sig, 1).then((t) => { order.push('b3'); return t; });
    const b4 = acquireTextLane('p-set-cap', 3, 'background', sig, 1).then((t) => { order.push('b4'); return t; });
    await flushMicrotasks();
    expect(order).toEqual([]);

    // Lowering the cap to 1 at revision 2 leaves b1 and b2 running, and holds waiters until active < 1.
    setTextLaneCap('p-set-cap', 1, 2);

    b1.release();
    await flushMicrotasks();
    // Still 1 active (b2), so at cap 1 nothing starts.
    expect(order).toEqual([]);

    // A later acquire at revision 1 with cap 3 cannot raise the cap back above 1.
    const staleInt = acquireTextLane('p-set-cap', 3, 'interactive', sig, 1).then((t) => { order.push('staleInt'); return t; });
    await flushMicrotasks();
    expect(order).toEqual([]);

    // Releasing b2 drops active to 0 (< 1); interactive waiter starts first, background waiters still hold.
    b2.release();
    const tStaleInt = await staleInt;
    await flushMicrotasks();
    expect(order).toEqual(['staleInt']);

    tStaleInt.release();
    const tB3 = await b3;
    await flushMicrotasks();
    expect(order).toEqual(['staleInt', 'b3']);

    tB3.release();
    const tB4 = await b4;
    expect(order).toEqual(['staleInt', 'b3', 'b4']);
    tB4.release();
  });

  test('setTextLaneCap ignores a lower revision and drains waiters when a newer revision raises the cap', async () => {
    const sig = new AbortController().signal;
    const order: string[] = [];

    const h1 = await acquireTextLane('p-set-rev', 1, 'interactive', sig, 3);
    const w1 = acquireTextLane('p-set-rev', 1, 'interactive', sig, 3).then((t) => { order.push('w1'); return t; });
    await flushMicrotasks();
    expect(order).toEqual([]);

    // Lower revision cannot raise the cap.
    setTextLaneCap('p-set-rev', 4, 2);
    await flushMicrotasks();
    expect(order).toEqual([]);

    // Newer revision raises the cap and immediately drains waiters.
    setTextLaneCap('p-set-rev', 2, 4);
    const tW1 = await w1;
    expect(order).toEqual(['w1']);

    tW1.release();
    // Lower revision cannot lower the cap either.
    setTextLaneCap('p-set-rev', 1, 3);
    const h2 = await acquireTextLane('p-set-rev', 2, 'interactive', sig, 3);
    expect(h2.queuedMs).toBe(0);

    h1.release();
    h2.release();
  });

  test('setTextLaneCap for a provider with no lane yet creates it so older-revision acquires admit only the new cap', async () => {
    const sig = new AbortController().signal;
    setTextLaneCap('p-unseen', 1, 2);
    expect(textLaneIdleMs('p-unseen')).toBe(Number.POSITIVE_INFINITY);

    const t1 = await acquireTextLane('p-unseen', 4, 'interactive', sig, 1);
    expect(t1.queuedMs).toBe(0);

    let t2Granted = false;
    const t2Promise = acquireTextLane('p-unseen', 4, 'interactive', sig, 1).then((t) => {
      t2Granted = true;
      return t;
    });
    await flushMicrotasks();
    expect(t2Granted).toBe(false);

    t1.release();
    const t2 = await t2Promise;
    expect(t2Granted).toBe(true);
    t2.release();
  });

  test('textLaneIdleMs covers never-used, active/waiting, and released states', async () => {
    let now = 10_000;
    setTextLaneClockForTests(() => now);
    const sig = new AbortController().signal;

    // Never had a call in this process.
    expect(textLaneIdleMs('p-idle')).toBe(Number.POSITIVE_INFINITY);

    // Active call => 0.
    const t1 = await acquireTextLane('p-idle', 1, 'interactive', sig, 1);
    now = 10_500;
    expect(textLaneIdleMs('p-idle')).toBe(0);

    // Waiter queued => still 0 across handoff.
    const t2Promise = acquireTextLane('p-idle', 1, 'background', sig, 1);
    t1.release();
    expect(textLaneIdleMs('p-idle')).toBe(0);
    const t2 = await t2Promise;
    now = 11_000;
    expect(textLaneIdleMs('p-idle')).toBe(0);

    // Released => elapsed time since last release.
    t2.release();
    expect(textLaneIdleMs('p-idle')).toBe(0);
    now = 14_250;
    expect(textLaneIdleMs('p-idle')).toBe(3_250);
  });

  test('property: random acquire, release and abort sequences across mixed revisions preserve cap, background reserve, priority and liveness', async () => {
    type Op =
      | { readonly kind: 'acquire'; readonly cls: TextLaneClass; readonly revIndex: number }
      | { readonly kind: 'release'; readonly pick: number }
      | { readonly kind: 'abort'; readonly pick: number };

    const opArb: fc.Arbitrary<Op> = fc.oneof(
      fc.record({
        kind: fc.constant('acquire' as const),
        cls: fc.constantFrom<TextLaneClass>('interactive', 'background'),
        revIndex: fc.nat({ max: 16 }),
      }),
      fc.record({ kind: fc.constant('release' as const), pick: fc.nat({ max: 32 }) }),
      fc.record({ kind: fc.constant('abort' as const), pick: fc.nat({ max: 32 }) }),
    );

    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 6 }), { minLength: 2, maxLength: 5 }),
        fc.array(opArb, { minLength: 1, maxLength: 50 }),
        async (capsByRevision, ops) => {
          resetTextLanesForTests();
          const providerId = `prop-${capsByRevision.join('-')}`;

          interface Entry {
            readonly id: number;
            readonly cls: TextLaneClass;
            readonly ac: AbortController;
            state: 'pending' | 'waiting' | 'active' | 'released' | 'aborted';
            ticket: TextLaneTicket | null;
          }

          const entries: Entry[] = [];
          let nextId = 0;
          let activeInteractive = 0;
          let activeBackground = 0;
          let waitingInteractive = 0;
          let waitingBackground = 0;
          let backgroundStartedWhileInteractiveWaited = false;
          let grantExceededCap = false;
          let grantExceededBg = false;
          let highestRev: number | null = null;
          let currentCap = 0;
          // Tracks `currentCap`, or the shrinking in-flight count when a newer revision lowers the cap below active calls.
          let allowedActive = 0;
          let allowedBg = 0;

          const activeEntries = () => entries.filter((e) => e.state === 'active');
          const waitingEntries = () => entries.filter((e) => e.state === 'waiting');

          const releaseEntry = (holder: Entry): void => {
            if (holder.ticket === null) return;
            holder.state = 'released';
            if (holder.cls === 'interactive') activeInteractive -= 1;
            else activeBackground -= 1;
            const active = activeInteractive + activeBackground;
            allowedActive = Math.max(currentCap, Math.min(allowedActive, active));
            allowedBg = Math.max(Math.max(1, currentCap - 1), Math.min(allowedBg, activeBackground));
            holder.ticket.release();
          };

          const assertInvariants = () => {
            if (highestRev === null) return;
            const active = activeInteractive + activeBackground;
            expect(grantExceededCap).toBe(false);
            expect(grantExceededBg).toBe(false);
            expect(active).toBeLessThanOrEqual(allowedActive);
            expect(activeBackground).toBeLessThanOrEqual(allowedBg);
            expect(backgroundStartedWhileInteractiveWaited).toBe(false);
            // If an interactive call is waiting, at least `currentCap` slots must be occupied.
            if (waitingInteractive > 0) {
              expect(active).toBeGreaterThanOrEqual(currentCap);
            }
          };

          for (const op of ops) {
            if (op.kind === 'acquire') {
              const rev = op.revIndex % capsByRevision.length;
              const opCap = capsByRevision[rev] ?? 1;
              if (highestRev === null || rev >= highestRev) {
                highestRev = rev;
                currentCap = opCap;
                const active = activeInteractive + activeBackground;
                allowedActive = Math.max(currentCap, active);
                allowedBg = Math.max(Math.max(1, currentCap - 1), activeBackground);
              }

              const ac = new AbortController();
              const entry: Entry = {
                id: nextId++,
                cls: op.cls,
                ac,
                state: 'pending',
                ticket: null,
              };
              entries.push(entry);

              const p = acquireTextLane(providerId, opCap, op.cls, ac.signal, rev);
              p.then(
                (ticket) => {
                  const wasWaiting = entry.state === 'waiting';
                  if (entry.cls === 'interactive') {
                    if (wasWaiting) waitingInteractive -= 1;
                    activeInteractive += 1;
                  } else {
                    if (waitingInteractive > 0) {
                      backgroundStartedWhileInteractiveWaited = true;
                    }
                    if (wasWaiting) waitingBackground -= 1;
                    activeBackground += 1;
                    if (activeBackground > Math.max(1, currentCap - 1)) {
                      grantExceededBg = true;
                    }
                  }
                  if (activeInteractive + activeBackground > currentCap) {
                    grantExceededCap = true;
                  }
                  entry.state = 'active';
                  entry.ticket = ticket;
                },
                () => {
                  if (entry.state === 'waiting') {
                    if (entry.cls === 'interactive') waitingInteractive -= 1;
                    else waitingBackground -= 1;
                  }
                  entry.state = 'aborted';
                },
              );
              await flushMicrotasks();
              if (entry.state === 'pending') {
                entry.state = 'waiting';
                if (entry.cls === 'interactive') waitingInteractive += 1;
                else waitingBackground += 1;
              }
              assertInvariants();
            } else if (op.kind === 'release') {
              const holders = activeEntries();
              const chosen = holders.length > 0 ? holders[op.pick % holders.length] : undefined;
              if (chosen?.ticket != null) {
                releaseEntry(chosen);
                await flushMicrotasks();
                assertInvariants();
              }
            } else {
              const waiters = waitingEntries();
              const chosen = waiters.length > 0 ? waiters[op.pick % waiters.length] : undefined;
              if (chosen !== undefined) {
                chosen.ac.abort(new Error(`abort-${chosen.id}`));
                await flushMicrotasks();
                assertInvariants();
              }
            }
          }

          // Release every active holder until no active or waiting entries remain.
          let guard = 0;
          while (activeEntries().length > 0 && guard < entries.length + 10) {
            guard += 1;
            for (const holder of activeEntries()) {
              releaseEntry(holder);
            }
            await flushMicrotasks();
            assertInvariants();
          }

          // Every non-aborted acquire must have been granted and released.
          expect(activeInteractive).toBe(0);
          expect(activeBackground).toBe(0);
          expect(waitingInteractive).toBe(0);
          expect(waitingBackground).toBe(0);
          for (const entry of entries) {
            expect(entry.state === 'released' || entry.state === 'aborted').toBe(true);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
