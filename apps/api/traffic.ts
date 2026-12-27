import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { Redis } from "ioredis";

export const redis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, {
      enableOfflineQueue: false,
      commandTimeout: 250,
      connectTimeout: 1000,
      maxRetriesPerRequest: 1,
    })
  : undefined;
redis?.on("error", () => console.warn("Redis unavailable, using local limits"));

export class Busy extends Error {
  constructor(readonly retry = 2) {
    super("Upstream busy");
  }
}
export class Overloaded extends Busy {}
export class Lane {
  private active = 0;
  private waiting = new Set<() => void>();
  constructor(
    private slots: number,
    private capacity: number,
    private timeout = 2500,
  ) {}
  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.active < this.slots) this.active++;
    else {
      if (this.waiting.size >= this.capacity) throw new Overloaded();
      await new Promise<void>((resolve, reject) => {
        const resume = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          this.waiting.delete(resume);
          reject(new Overloaded());
        }, this.timeout);
        this.waiting.add(resume);
      });
    }
    try {
      return await work();
    } finally {
      const next = this.waiting.values().next().value;
      if (next) {
        this.waiting.delete(next);
        next();
      } else this.active--;
    }
  }
}
export const quoting = new AsyncLocalStorage<boolean>();
// Queue whole quotes before reading the ledger. Otherwise five parallel
// lookups per request can swamp the read queue and age the snapshot.
const plans = new Lane(50, 100, 12000);
export function discover<T>(work: () => Promise<T>) {
  return plans.run(() => quoting.run(true, work));
}
const discovery = new Lane(24, 512),
  validation = new Lane(20, 400);
// Admission precedes fresh validation. Leave room for the 12s Horizon
// timeout within the app's 24s request window. Never queue a pending row.
export const relay = new Lane(32, 100, 9000);
const paused = new Map<string, number>();
export function available(origin: string) {
  const delay = (paused.get(origin) ?? 0) - Date.now();
  if (delay > 0) throw new Busy(Math.ceil(delay / 1000));
}
export function throttle(origin: string, r: Response) {
  if (r.status !== 429) return;
  const h = r.headers.get("retry-after")?.trim();
  const ms =
    h && /^\d+$/.test(h)
      ? Number(h) * 1000
      : h
        ? Date.parse(h) - Date.now()
        : NaN;
  const delay = Math.max(1000, Number.isFinite(ms) ? ms : 10000);
  paused.set(origin, Math.max(paused.get(origin) ?? 0, Date.now() + delay));
  console.warn("Provider throttled", origin, delay);
}
const inflight = new Map<string, Promise<unknown>>();
const cache = new Map<string, { until: number; data: string }>();
export async function shared<T>(
  key: string,
  work: () => Promise<T>,
  market = false,
): Promise<T> {
  if (!quoting.getStore()) return work();
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  if (inflight.size >= 1024) throw new Overloaded();
  const load = async () => {
    if (!market) return work();
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return JSON.parse(hit.data);
    const id = "fuse:market:v1:" + hash(key);
    if (redis?.status === "ready") {
      try {
        const data = await redis.get(id);
        if (data) return JSON.parse(data);
      } catch {
        /* Optional cache miss */
      }
    }
    const value = await work();
    const data = JSON.stringify(value);
    if (value != null && data.length <= 32768) {
      if (cache.size >= 512) cache.delete(cache.keys().next().value!);
      cache.set(key, { until: Date.now() + 1500, data });
      if (redis?.status === "ready")
        void redis.set(id, data, "PX", 1500).catch(() => {});
    }
    return value;
  };
  const result = load();
  inflight.set(key, result);
  try {
    return await result;
  } finally {
    inflight.delete(key);
  }
}
export function upstream<T>(
  url: string,
  consume: (response: Response) => Promise<T>,
  timeout = 6500,
) {
  return (quoting.getStore() ? discovery : validation).run(async () => {
    const origin = new URL(url).origin;
    available(origin);
    const r = await fetch(url, {
      signal: AbortSignal.timeout(timeout),
      cache: "no-store",
      redirect: "error",
    });
    throttle(origin, r);
    try {
      if (r.status === 429) available(origin);
      return await consume(r);
    } finally {
      if (!r.bodyUsed) await r.body?.cancel();
    }
  });
}
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const counters = new Map<string, { count: number; until: number }>();
export async function limit(key: string, max: number) {
  const id = "fuse:rate:" + hash(key);
  const now = Date.now();
  let local = counters.get(id);
  if (!local || local.until <= now) {
    if (counters.size >= 20000) counters.delete(counters.keys().next().value!);
    local = { count: 0, until: now + 60000 };
    counters.set(id, local);
  }
  let count = ++local.count,
    ttl = local.until - now;
  if (redis?.status === "ready") {
    try {
      const [total, left] = (await redis.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('PEXPIRE',KEYS[1],60000) end; return {n,redis.call('PTTL',KEYS[1])}",
        1,
        id,
      )) as number[];
      count = total;
      ttl = left;
    } catch {
      /* Keep enforcing local budgets during outages. */
    }
  }
  if (count > max)
    throw Object.assign(new Error("Rate limited"), {
      statusCode: 429,
      retry: Math.max(1, Math.ceil(ttl / 1000)),
    });
}
