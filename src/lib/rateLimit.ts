// A small in-memory rate limiter.
//
// Counts are kept in this process's memory. That is enough while SciPlan runs
// as one server (a single Railway instance), because every request reaches the
// same process. Two things follow from it:
//   - counts start again from zero when the server restarts, and
//   - each extra instance would keep its own counts, so a deployment with more
//     than one instance needs a shared store (Redis, or a table in Postgres)
//     behind this same interface.

export interface RateRule {
  /** How many events are allowed… */
  limit: number;
  /** …within this many milliseconds. */
  windowMs: number;
}

export interface RateDecision {
  ok: boolean;
  /** Seconds until another event would be allowed; 0 when `ok`. */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  /** Whether another event would be allowed right now. Records nothing. */
  check(key: string, now?: number): RateDecision;
  /** Record an event, whether or not it was allowed. */
  hit(key: string, now?: number): void;
  /** Record an event if it is allowed, in one step. */
  take(key: string, now?: number): RateDecision;
  /** Take back the most recent event, for one that turned out not to happen. */
  refund(key: string): void;
  /** Forget everything recorded for a key. */
  reset(key: string): void;
}

interface Bucket {
  /** When each remembered event happened, oldest first. */
  times: number[];
  /** When the newest event stops counting towards every rule. */
  expires: number;
}

interface Store {
  buckets: Map<string, Bucket>;
  lastSweep: number;
}

// Next.js builds each route into its own bundle, and a module can be loaded
// once per bundle. Keeping the counts on `globalThis` gives every copy of this
// module the same ones.
const STORE = Symbol.for("sciplan.rateLimit");

// Keys can come from outside (a client address), so the store is bounded:
// expired entries are swept regularly, and beyond this many the least recently
// used are dropped.
const MAX_BUCKETS = 20_000;
const SWEEP_EVERY_MS = 60_000;

function store(): Store {
  const g = globalThis as { [STORE]?: Store };
  return (g[STORE] ??= { buckets: new Map(), lastSweep: 0 });
}

function sweep(s: Store, now: number): void {
  s.lastSweep = now;
  for (const [key, bucket] of s.buckets) {
    if (bucket.expires <= now) s.buckets.delete(key);
  }
  // A Map lists its keys in insertion order, and `hit` re-inserts the key it
  // touches, so the first keys are the ones used longest ago.
  for (const key of s.buckets.keys()) {
    if (s.buckets.size <= MAX_BUCKETS) break;
    s.buckets.delete(key);
  }
}

/**
 * Make a limiter that allows an event only while every rule is satisfied, for
 * example at most 10 an hour and at most 30 a day. `name` keeps its keys apart
 * from other limiters'.
 */
export function createRateLimiter(name: string, rules: RateRule[]): RateLimiter {
  if (!rules.length) throw new Error("A rate limiter needs at least one rule.");
  for (const rule of rules) {
    if (!(rule.limit >= 1) || !(rule.windowMs > 0)) {
      throw new Error("A rate rule needs a limit of at least 1 and a window longer than 0.");
    }
  }
  // Whether a rule is met depends only on its `limit` most recent events, so
  // nothing older than the largest limit needs to be kept.
  const keep = Math.max(...rules.map((r) => r.limit));
  const longest = Math.max(...rules.map((r) => r.windowMs));
  const full = (key: string) => `${name}\u0000${key}`;

  function check(key: string, now: number = Date.now()): RateDecision {
    const bucket = store().buckets.get(full(key));
    if (!bucket) return { ok: true, retryAfterSeconds: 0 };
    const { times } = bucket;
    let retryAt = 0;
    for (const rule of rules) {
      if (times.length < rule.limit) continue;
      // The rule is broken while its `limit`-th most recent event is still
      // inside the window, and is met again the moment that event leaves it.
      const pivot = times[times.length - rule.limit];
      if (pivot > now - rule.windowMs) {
        retryAt = Math.max(retryAt, pivot + rule.windowMs);
      }
    }
    if (retryAt <= now) return { ok: true, retryAfterSeconds: 0 };
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, Math.ceil((retryAt - now) / 1000)),
    };
  }

  function hit(key: string, now: number = Date.now()): void {
    const s = store();
    const k = full(key);
    const bucket = s.buckets.get(k) ?? { times: [], expires: 0 };
    // Keep the list in order even if the clock steps backwards.
    const last = bucket.times[bucket.times.length - 1] ?? 0;
    const at = Math.max(now, last);
    bucket.times.push(at);
    if (bucket.times.length > keep) {
      bucket.times.splice(0, bucket.times.length - keep);
    }
    bucket.expires = at + longest;
    s.buckets.delete(k);
    s.buckets.set(k, bucket);
    if (now - s.lastSweep >= SWEEP_EVERY_MS || s.buckets.size > MAX_BUCKETS) {
      sweep(s, now);
    }
  }

  function take(key: string, now: number = Date.now()): RateDecision {
    const decision = check(key, now);
    if (decision.ok) hit(key, now);
    return decision;
  }

  function refund(key: string): void {
    const s = store();
    const k = full(key);
    const bucket = s.buckets.get(k);
    if (!bucket) return;
    bucket.times.pop();
    if (!bucket.times.length) s.buckets.delete(k);
  }

  function reset(key: string): void {
    store().buckets.delete(full(key));
  }

  return { check, hit, take, refund, reset };
}

/** Forget every count, in every limiter. For tests. */
export function clearAllRateLimits(): void {
  const s = store();
  s.buckets.clear();
  s.lastSweep = 0;
}

/** How many keys are being remembered across all limiters. For tests. */
export function rateLimitKeyCount(): number {
  return store().buckets.size;
}
