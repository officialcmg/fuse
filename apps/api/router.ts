import {
  type Coin,
  type Intent,
  type Leg,
  type Plan,
  coins,
  base,
  units,
  fmt,
  ceiling,
  check,
  tolerance,
  min,
  positive,
  max,
  validate,
} from "@fuse/core";
export type Book = { free: bigint; room: bigint; enabled: boolean };
export type Portfolio = Record<Coin, Book>;
export type Snapshot = {
  funds: Portfolio;
  recipient: Portfolio;
  sequence: string;
  ledger: number;
  fee: bigint;
  required: boolean;
  at: number;
};
export type Rates = Record<Coin, bigint>;
export type Route = { cost: bigint; out: bigint; path: Coin[] };
export type Lookup = (
  coin: Coin,
  n: bigint,
  kind: "send" | "receive",
) => Promise<Route[]>;
export const now = () => Math.floor(Date.now() / 1000);
export function table<T>(get: (c: Coin) => T) {
  return Object.fromEntries(coins.map((c) => [c, get(c)])) as Record<Coin, T>;
}
export function spendable(s: Snapshot, i: Intent, ops = 1) {
  return table((c) =>
    i.exclude.includes(c) || !s.funds[c].enabled
      ? 0n
      : positive(
          s.funds[c].free -
            units(i.protect[c] ?? "0") -
            (c === "XLM" ? s.fee * BigInt(ops) : 0n),
        ),
  );
}
export function preflight(s: Snapshot, i: Intent) {
  const d = i.receiveAsset,
    amount = units(i.receiveAmount);
  check(
    !s.required || i.memo !== "" || i.destination !== base(i.destination),
    "Recipient requires a memo.",
  );
  check(
    s.recipient[d].enabled,
    "Recipient must enable " + d + " or choose another asset.",
  );
  check(
    s.recipient[d].room >= amount,
    "Recipient has insufficient receiving capacity.",
  );
  check(
    s.funds.XLM.free >= s.fee + units(i.protect.XLM ?? "0"),
    "Insufficient XLM for the fee and reserve.",
  );
  if (i.mode === "single") {
    check(
      s.funds[d].enabled,
      "Enable " +
        d +
        " in your wallet and refresh, or choose direct delivery for a compatible recipient.",
    );
    check(
      s.funds[d].room >= positive(amount - spendable(s, i)[d]),
      "Insufficient temporary receiving capacity.",
    );
  }
}
export function guard(p: Plan, s: Snapshot, rates?: Rates) {
  const i = p.intent;
  validate(p, i);
  preflight(s, i);
  const fee = BigInt(p.fee);
  check(
    fee >=
      s.fee *
        BigInt(
          p.legs.length +
            Number(
              i.mode === "single" &&
                !p.legs.some((l) => l.coin === i.receiveAsset),
            ),
        ),
    "Network fee changed.",
  );
  if (i.mode === "single")
    check(
      s.funds[i.receiveAsset].room >=
        p.legs.reduce(
          (amount, l) =>
            amount + (l.coin === i.receiveAsset ? 0n : units(l.output)),
          0n,
        ),
      "Insufficient temporary receiving capacity.",
    );
  check(s.sequence === p.sequence, "Account sequence changed. Refresh quote.");
  check(
    s.funds.XLM.free >= fee + units(i.protect.XLM ?? "0"),
    "Not enough XLM for fees.",
  );
  for (const l of p.legs) {
    const free = spendable(s, i, 0)[l.coin];
    check(
      units(l.cap) <= free - (l.coin === "XLM" ? fee : 0n),
      "Funds changed. Request a new quote.",
    );
    if (l.coin !== i.receiveAsset)
      check(
        rates &&
          sane(rates, l.coin, i.receiveAsset, units(l.cap), units(l.output)),
        "Price outside safety limits.",
      );
  }
  check(now() - s.at <= 20, "Stale ledger.");
}
export function sane(r: Rates, c: Coin, d: Coin, cost: bigint, out: bigint) {
  const a = cost * r[c] * 100n,
    b = out * r[d];
  return cost > 0n && out > 0n && a >= b * 97n && a <= b * 103n;
}
// The route class and user limit are hard ceilings. Freeze the selected tolerance in XDR.
const observations: { at: number; rates: Rates }[] = [];
export function observe(rates: Rates) {
  const at = now();
  while (observations.length && observations[0].at < at - 120)
    observations.shift();
  observations.push({ at, rates });
  return rates;
}
export function calibrated(
  path: Coin[],
  limit: number,
  impact: number,
  movement: number,
  age: number,
) {
  const floor = path.includes("XLM") ? 15 : path.includes("EURC") ? 6 : 2;
  return Math.min(
    tolerance(path, limit),
    floor +
      Math.ceil(impact / 5) +
      Math.ceil(movement) +
      Math.ceil(Math.max(0, age) / 2) +
      2 * (path.length - 2),
  );
}
function volatility(path: Coin[], r: Rates) {
  return Math.max(
    0,
    ...observations.flatMap((o) =>
      path.map((c) => Math.abs(Number(((o.rates[c] - r[c]) * 10000n) / r[c]))),
    ),
  );
}
function edges(path: Coin[]) {
  return path.slice(1).map((a, j) => [a, path[j]].sort().join("/"));
}
function orders<T>(a: T[]): T[][] {
  return a.length
    ? a.flatMap((x) => orders(a.filter((y) => x !== y)).map((r) => [x, ...r]))
    : [[]];
}
export async function route(
  s: Snapshot,
  i: Intent,
  prices: () => Promise<Rates>,
  lookup: Lookup,
  capacity = false,
) {
  const d = i.receiveAsset,
    due = units(i.receiveAmount);
  if (!capacity) preflight(s, i);
  function finish(legs: Leg[], r?: Rates) {
    const ops =
      legs.length +
      Number(i.mode === "single" && !legs.some((l) => l.coin === d));
    const p = {
      intent: i,
      legs,
      sequence: s.sequence,
      ledger: s.ledger,
      quoted: now(),
      expires: now() + 75,
      fee: String(s.fee * BigInt(ops)),
    };
    guard(p, s, r);
    return p;
  }
  if (!capacity && spendable(s, i, 1)[d] >= due)
    return finish([
      {
        coin: d,
        estimate: fmt(due),
        cap: fmt(due),
        output: fmt(due),
        path: [],
        bps: 0,
      },
    ]);
  const r = await prices();
  const memo = new Map<string, Promise<Route[]>>();
  const fetchRoutes: Lookup = (c, n, kind) => {
    const key = c + kind + n;
    if (!memo.has(key)) memo.set(key, lookup(c, n, kind));
    return memo.get(key)!;
  };
  const candidates: { legs: Leg[]; score: bigint }[] = [];
  let indicative = 0n;
  // Enumerate fee budgets. Only accept plans with the corresponding operation count.
  for (let count = 1; count <= 4; count++) {
    if (s.funds.XLM.free < s.fee * BigInt(count) + units(i.protect.XLM ?? "0"))
      break;
    const free = spendable(s, i, count);
    const sources = coins.filter((c) => c !== d && free[c] > 0n);
    // A direct one-swap payment may fit when adding an existing balance costs another fee.
    const swapOnly = i.mode === "direct" && count === 1;
    const overhead = Number(i.mode === "single" || (!swapOnly && free[d] > 0n));
    if (capacity && count === 1) indicative = free[d];
    if (count > sources.length + overhead) continue;
    const swaps = count - overhead;
    if (swaps < 1) continue;
    const direct = swapOnly ? 0n : min(free[d], due);
    const fixed: Leg[] = direct
      ? [
          {
            coin: d,
            estimate: fmt(direct),
            cap: fmt(direct),
            output: fmt(direct),
            path: [],
            bps: 0,
          },
        ]
      : [];
    const need = due - direct;
    const caps =
      !capacity && swaps === 1
        ? []
        : await Promise.all(
            sources.map(async (c) => {
              const budget =
                (free[c] * 10000n) / (10000n + BigInt(i.maxSlippageBps));
              let n = capacity
                ? budget
                : min(budget, (need * r[d] * 104n) / (100n * r[c]) + 1n);
              // Thin books can reject a full-balance probe but serve smaller allocations.
              let options: Route[] = [];
              for (let attempt = 0; attempt < 3 && n > 0n; attempt++, n /= 2n) {
                options = (await fetchRoutes(c, n, "send")).filter(
                  (q) => q.cost === n && sane(r, c, d, q.cost, q.out),
                );
                if (options.length) break;
              }
              return {
                c,
                options,
                limit: options.reduce((m, q) => (q.out > m ? q.out : m), 0n),
              };
            }),
          );
    if (capacity) {
      function explore(idx: number, used: string[], left: number): bigint {
        if (!left) return 0n;
        if (idx === caps.length) return 0n;
        const { c, options } = caps[idx];
        let best = explore(idx + 1, used, left);
        for (const q of options) {
          const pairs = edges([c, ...q.path, d]);
          if (pairs.some((k) => used.includes(k))) continue;
          const sum = q.out + explore(idx + 1, [...used, ...pairs], left - 1);
          if (sum > best) best = sum;
        }
        return best;
      }
      const room =
        i.mode === "single" ? (s.funds[d].enabled ? s.funds[d].room : 0n) : max;
      const estimate =
        (swapOnly ? 0n : free[d]) + min(room, explore(0, [], swaps));
      if (estimate > indicative) indicative = estimate;
      continue;
    }
    // Enumerate endpoints, balanced splits and quarter splits. Dedupe requests across orders.
    const eligible = caps.filter((x) => x.limit > 0n);
    type Allocation = { c: Coin; n: bigint };
    const splits = new Map<string, Allocation[]>();
    function add(allocation: Allocation[]) {
      if (allocation.reduce((v, x) => v + x.n, 0n) !== need) return;
      const a = allocation
        .filter((x) => x.n > 0n)
        .sort((x, y) => coins.indexOf(x.c) - coins.indexOf(y.c));
      if (a.length !== swaps) return;
      splits.set(a.map((x) => x.c + x.n).join(), a);
    }
    // A maximum-size probe may use a shared intermediate. Leave slack on
    // every leg so slightly dearer independent paths can fit their budgets.
    if (swaps > 1 && swaps === sources.length) {
      const weights = sources.map((c) => free[c] * r[c]);
      const total = weights.reduce((a, b) => a + b, 0n);
      let left = need;
      add(
        sources.map((c, j) => {
          const n =
            j === sources.length - 1 ? left : (need * weights[j]) / total;
          left -= n;
          return { c, n };
        }),
      );
    }
    // A strict-send probe can overshoot a thin book or underestimate usable funds.
    if (swaps === 1) for (const c of sources) add([{ c, n: need }]);
    // Also try a thin book for just the residual after known sources.
    if (swaps > 1)
      for (const last of sources) {
        for (const order of orders(eligible.filter((x) => x.c !== last))) {
          const partial = order
            .slice(0, swaps - 1)
            .map(({ c, limit }) => ({ c, n: limit }));
          const residual = need - partial.reduce((sum, x) => sum + x.n, 0n);
          if (residual > 0n) add([...partial, { c: last, n: residual }]);
        }
      }
    for (const order of orders(eligible)) {
      let left = need;
      add(
        order.map(({ c, limit }) => {
          const n = min(limit, left);
          left -= n;
          return { c, n };
        }),
      );
      for (let count = 2; count <= order.length; count++) {
        const subset = order.slice(0, count);
        for (const weights of count === 2
          ? [
              [1, 1],
              [1, 3],
            ]
          : [
              [1, 1, 1],
              [2, 1, 1],
            ]) {
          const denominator = BigInt(weights.reduce((a, b) => a + b));
          let remainder = need;
          const a = subset.map(({ c }, j) => {
            const n =
              j === count - 1
                ? remainder
                : (need * BigInt(weights[j])) / denominator;
            remainder -= n;
            return { c, n };
          });
          if (a.every(({ n }, j) => n <= subset[j].limit)) add(a);
        }
      }
    }
    const requests = new Map<string, Allocation>();
    for (const a of splits.values())
      for (const leg of a) requests.set(leg.c + leg.n, leg);
    const quotes = new Map<string, Route[]>();
    const queue = [...requests.values()];
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const { c, n } = next;
          quotes.set(c + n, await fetchRoutes(c, n, "receive"));
        }
      }),
    );
    function combine(
      a: Allocation[],
      legs: Leg[],
      used: string[],
      score: bigint,
    ) {
      if (!a.length) {
        candidates.push({
          legs,
          score: score + direct * r[d] + BigInt(overhead) * s.fee * r.XLM,
        });
        return;
      }
      const [{ c, n }, ...rest] = a;
      for (const q of quotes.get(c + n) ?? []) {
        const path = [c, ...q.path, d],
          pairs = edges(path);
        if (
          pairs.some((k) => used.includes(k)) ||
          q.out !== n ||
          !sane(r, c, d, q.cost, n)
        )
          continue;
        const impact = Math.abs(
          Number(((q.cost * r[c] - n * r[d]) * 10000n) / (n * r[d])),
        );
        const bps = calibrated(
          path,
          i.maxSlippageBps,
          impact,
          volatility(path, r),
          now() - s.at,
        );
        const cap = ceiling(q.cost, bps);
        if (cap > free[c] || !sane(r, c, d, cap, n)) continue;
        const leg = {
          coin: c,
          path: q.path,
          bps,
          cap: fmt(cap),
          estimate: fmt(q.cost),
          output: fmt(n),
        };
        combine(
          rest,
          [...legs, leg],
          [...used, ...pairs],
          score + q.cost * r[c] + s.fee * r.XLM,
        );
      }
    }
    for (const a of splits.values()) combine(a, fixed, [], 0n);
  }
  if (capacity)
    return fmt(
      !s.recipient[d].enabled || now() - s.at > 20
        ? 0n
        : min(s.recipient[d].room, indicative),
    );
  const usesOutput = (candidate: (typeof candidates)[number]) =>
    candidate.legs.some((l) => l.coin === d);
  const preferred = candidates.filter(usesOutput);
  const best = (preferred.length ? preferred : candidates).sort((a, b) =>
    a.score < b.score
      ? -1
      : a.score > b.score
        ? 1
        : a.legs.length - b.legs.length,
  )[0];
  check(
    best,
    "No safe route. Check available balances, price limits or try a smaller payment.",
  );
  return finish(best.legs, r);
}
