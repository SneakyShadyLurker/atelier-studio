// Shared in-memory per-user admission primitives for HTTP routes:
// - concurrency gate (global + per-user in-flight counters: keys probe, text-provider probe)
// - token bucket with lazy idle eviction (metrics beacon, model health probe)

export interface UserConcurrencyGate {
  acquire(userId: string): boolean;
  release(userId: string): void;
  resetForTests(): void;
}

export function createUserConcurrencyGate(options: {
  readonly maxGlobal: number;
  readonly maxPerUser: number;
}): UserConcurrencyGate {
  let inFlightGlobal = 0;
  const inFlightByUser = new Map<string, number>();

  return {
    acquire(userId) {
      const userCount = inFlightByUser.get(userId) ?? 0;
      if (inFlightGlobal >= options.maxGlobal || userCount >= options.maxPerUser) return false;
      inFlightGlobal += 1;
      inFlightByUser.set(userId, userCount + 1);
      return true;
    },
    release(userId) {
      inFlightGlobal = Math.max(0, inFlightGlobal - 1);
      const next = Math.max(0, (inFlightByUser.get(userId) ?? 0) - 1);
      if (next === 0) inFlightByUser.delete(userId);
      else inFlightByUser.set(userId, next);
    },
    resetForTests() {
      inFlightGlobal = 0;
      inFlightByUser.clear();
    },
  };
}

export type TokenBucketTakeResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly retryAfterMs: number };

export interface UserTokenBucket {
  take(userId: string, now?: number): TokenBucketTakeResult;
  resetForTests(): void;
}

export function createUserTokenBucket(options: {
  readonly capacity: number;
  readonly refillIntervalMs: number;
  readonly idleEvictMs: number;
  readonly sweepIntervalMs: number;
}): UserTokenBucket {
  interface Bucket {
    tokens: number;
    lastRefill: number;
    lastSeen: number;
  }
  const buckets = new Map<string, Bucket>();
  let lastSweepAt = 0;

  const sweepIdle = (now: number): void => {
    if (now - lastSweepAt < options.sweepIntervalMs) return;
    lastSweepAt = now;
    for (const [userId, bucket] of buckets) {
      if (now - bucket.lastSeen > options.idleEvictMs) buckets.delete(userId);
    }
  };

  return {
    take(userId, now = Date.now()) {
      sweepIdle(now);
      let bucket = buckets.get(userId);
      if (!bucket) {
        bucket = { tokens: options.capacity, lastRefill: now, lastSeen: now };
        buckets.set(userId, bucket);
      } else {
        const elapsed = Math.max(0, now - bucket.lastRefill);
        const added = Math.floor(elapsed / options.refillIntervalMs);
        if (added > 0) {
          bucket.tokens = Math.min(options.capacity, bucket.tokens + added);
          bucket.lastRefill += added * options.refillIntervalMs;
        }
        bucket.lastSeen = now;
      }
      if (bucket.tokens <= 0) {
        const retryAfterMs = Math.max(1, options.refillIntervalMs - Math.max(0, now - bucket.lastRefill));
        return { ok: false, retryAfterMs };
      }
      bucket.tokens -= 1;
      return { ok: true };
    },
    resetForTests() {
      buckets.clear();
      lastSweepAt = 0;
    },
  };
}
