import {
  withMaxBuffer,
  targetsBalance,
  type Coin,
  type Intent,
  type Leg,
  type Plan,
  PaymentError,
  type RouteBlocker,
  routeBlockers,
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
export type Book = {
  balance?: bigint;
  free: bigint;
  room: bigint;
  enabled: boolean;
};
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
export type Lookup = ((
  coin: Coin,
  n: bigint,
  kind: "send" | "receive",
) => Promise<Route[]>) & { incomplete?: boolean };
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
function starting(s: Snapshot, i: Intent) {
  const b = s.funds[i.receiveAsset];
  return targetsBalance(i) ? (b.balance ?? b.free) : 0n;
}
function feeInOutput(i: Intent, fee: bigint) {
  return targetsBalance(i) && i.receiveAsset === "XLM" ? fee : 0n;
}
export function preflight(s: Snapshot, i: Intent) {
  const d = i.receiveAsset,
    amount = units(i.receiveAmount) - starting(s, i);
  check(
    amount > 0n,
    "Choose a final balance above your existing balance.",
    "TARGET_ALREADY_MET",
  );
  check(
    !s.required || i.memo !== "" || i.destination !== base(i.destination),
    "Recipient requires a memo.",
    "MEMO_REQUIRED",
  );
  check(
    s.recipient[d].enabled,
    "Recipient must enable " + d + " or choose another asset.",
    "RECIPIENT_ASSET_DISABLED",
  );
  check(
    s.recipient[d].room >= amount,
    "Recipient has insufficient receiving capacity.",
    "RECIPIENT_CAPACITY",
  );
  check(
    s.funds.XLM.free >= s.fee + units(i.protect.XLM ?? "0"),
    "Insufficient XLM for the fee and reserve.",
    "INSUFFICIENT_XLM",
  );
  if (i.mode === "single") {
    check(
      s.funds[d].enabled,
      "Enable " +
        d +
        " in your wallet and refresh, or choose direct delivery for a compatible recipient.",
      "SENDER_ASSET_DISABLED",
    );
    check(
      s.funds[d].room >=
        (targetsBalance(i) ? amount : positive(amount - spendable(s, i)[d])),
      "Insufficient temporary receiving capacity.",
      "SENDER_CAPACITY",
    );
  }
}
export function guard(p: Plan, s: Snapshot, rates?: Rates) {
  const i = p.intent;
  validate(p, i);
  if (targetsBalance(i))
    check(
      units(p.startingBalance!) === starting(s, i),
      "Starting balance changed. Request a new quote.",
      "BALANCE_CHANGED",
    );
  preflight(s, i);
  const fee = BigInt(p.fee);
  check(
    fee >=
      s.fee *
        BigInt(
          p.legs.length +
            Number(
              i.mode === "single" &&
                !targetsBalance(i) &&
                !p.legs.some((l) => l.coin === i.receiveAsset),
            ),
        ),
    "Network fee changed.",
    "FEE_CHANGED",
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
      "SENDER_CAPACITY",
    );
  check(
    s.sequence === p.sequence,
    "Account sequence changed. Refresh quote.",
    "SEQUENCE_CHANGED",
  );
  check(
    s.funds.XLM.free >= fee + units(i.protect.XLM ?? "0"),
    "Not enough XLM for fees.",
    "INSUFFICIENT_XLM",
  );
  for (const l of p.legs) {
    const free = spendable(s, i, 0)[l.coin];
    check(
      units(l.cap) <= free - (l.coin === "XLM" ? fee : 0n),
      "Funds changed. Request a new quote.",
      "BALANCE_CHANGED",
    );
    if (l.coin !== i.receiveAsset)
      check(
        rates &&
          sane(rates, l.coin, i.receiveAsset, units(l.cap), units(l.output)),
        "Price outside safety limits.",
        "PRICE_LIMIT",
      );
  }
  check(now() - s.at <= 20, "Stale ledger.", "STALE_LEDGER");
}
const minPricePercent = 97n;
const reasons: Record<RouteBlocker, string> = {
  NO_LIQUIDITY_FOUND:
    "No supported liquidity was found for the amounts checked. Try a smaller amount or request a new quote later.",
  PRICE_LIMIT:
    "The quoted conversion falls outside Fuse’s price limits. Try another funding asset or check again later.",
  SPEND_LIMIT:
    "The quoted swap maximum exceeds a spendable balance. Review your funding settings or try a smaller payment.",
  MARKET_OVERLAP:
    "The routes checked would reuse the same market. Try a different mix of funding assets.",
};
// An upper bound, never a quote. Even at the best price allowed by sane(),
// cost * inputRate * 100 must cover output * outputRate * minPricePercent.
// Ignoring slippage, depth and additional fees can only overestimate output.
function checkFunding(s: Snapshot, i: Intent, r?: Rates) {
  const d = i.receiveAsset,
    due = units(i.receiveAmount);
  const upper = (intent: Intent) => {
    const free = spendable(s, intent);
    if (targetsBalance(i)) free[d] = starting(s, i) - feeInOutput(i, s.fee);
    // If no conversion is possible we can diagnose a shortfall without prices.
    if (!r)
      return coins.some((c) => c !== d && free[c] > 0n) ? undefined : free[d];
    return coins.reduce(
      (sum, c) =>
        sum +
        (c === d
          ? free[c]
          : (free[c] * r[c] * 100n) / (minPricePercent * r[d])),
      0n,
    );
  };
  const selected = upper(i);
  if (selected === undefined || selected >= due) return;
  const unrestricted =
    i.exclude.length || Object.keys(i.protect).length
      ? upper({ ...i, protect: {}, exclude: [] })
      : selected;
  if (unrestricted === undefined) return;
  if (unrestricted >= due)
    throw new PaymentError(
      "The selected balances cannot cover this payment. Review excluded assets and amounts set aside.",
      "FUNDING_RESTRICTED",
    );
  throw new PaymentError(
    "Spendable balances cannot cover this amount within Fuse’s price limits. Add funds or try a smaller payment.",
    "INSUFFICIENT_FUNDS",
  );
}
export function sane(r: Rates, c: Coin, d: Coin, cost: bigint, out: bigint) {
  const a = cost * r[c] * 100n,
    b = out * r[d];
  return cost > 0n && out > 0n && a >= b * minPricePercent && a <= b * 103n;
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
function quoteTolerance(s: Snapshot, i: Intent, r: Rates, c: Coin, q: Route) {
  const d = i.receiveAsset,
    n = q.out,
    path = [c, ...q.path, d];
  const impact = Math.abs(
    Number(((q.cost * r[c] - n * r[d]) * 10000n) / (n * r[d])),
  );
  return calibrated(
    path,
    i.maxSlippageBps,
    impact,
    volatility(path, r),
    now() - s.at,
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
  const target = targetsBalance(i),
    start = starting(s, i);
  if (!capacity) preflight(s, i);
  function finish(legs: Leg[], r?: Rates) {
    const ops =
      legs.length +
      Number(!target && i.mode === "single" && !legs.some((l) => l.coin === d));
    const p = {
      ...(target ? { startingBalance: fmt(start) } : {}),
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
  if (!target && !capacity && spendable(s, i, 1)[d] >= due)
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
  if (!target && !capacity && i.mode === "single")
    check(
      s.funds.XLM.free >= 2n * s.fee + units(i.protect.XLM ?? "0"),
      "Insufficient XLM for the swap and final payment fees. Leave more XLM available.",
      "INSUFFICIENT_XLM",
    );
  if (!capacity) checkFunding(s, i);
  const r = await prices();
  if (!capacity) checkFunding(s, i, r);
  const rejected = new Set<RouteBlocker>();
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
    const swapOnly = target || (i.mode === "direct" && count === 1);
    const overhead = Number(
      !target && (i.mode === "single" || (!swapOnly && free[d] > 0n)),
    );
    if (capacity && count === 1) indicative = target ? start : free[d];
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
    const need = capacity
      ? 0n
      : due - start - direct + feeInOutput(i, s.fee * BigInt(count));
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
        (swapOnly ? 0n : free[d]) +
        min(room, explore(0, [], swaps)) +
        start -
        feeInOutput(i, s.fee * BigInt(count));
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
      const options = quotes.get(c + n) ?? [];
      if (!options.length) rejected.add("NO_LIQUIDITY_FOUND");
      for (const q of options) {
        const path = [c, ...q.path, d],
          pairs = edges(path);
        if (q.out !== n) continue;
        if (!sane(r, c, d, q.cost, n)) {
          rejected.add("PRICE_LIMIT");
          continue;
        }
        const bps = quoteTolerance(s, i, r, c, q);
        const cap = ceiling(q.cost, bps);
        if (!sane(r, c, d, cap, n)) {
          rejected.add("PRICE_LIMIT");
          continue;
        }
        if (cap > free[c]) {
          rejected.add("SPEND_LIMIT");
          continue;
        }
        if (pairs.some((k) => used.includes(k))) {
          rejected.add("MARKET_OVERLAP");
          continue;
        }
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
        : min(s.recipient[d].room + start, indicative),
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
  if (!best) {
    if (lookup.incomplete) throw Error("Market data incomplete.");
    check(now() - s.at <= 20, "Stale ledger.", "STALE_LEDGER");
    const blockers = routeBlockers.filter((code) => rejected.has(code));
    if (blockers.length === 1)
      throw new PaymentError(reasons[blockers[0]], blockers[0]);
    throw new PaymentError(
      "No safe route. Check available balances, price limits or try a smaller payment.",
      "NO_SAFE_ROUTE",
      blockers,
    );
  }
  return finish(best.legs, r);
}

// Search by input budget. A strict-send result is only a probe: every output
// must also have a strict-receive quote before it can enter a signable plan.
export async function maximum(
  s: Snapshot,
  request: Intent,
  prices: () => Promise<Rates>,
  lookup: Lookup,
  xlmBuffer?: string,
): Promise<Plan> {
  const i = withMaxBuffer(request, xlmBuffer);
  check(
    s.funds.XLM.free >= s.fee + units(i.protect.XLM ?? "0"),
    "Leave enough XLM for the fee and the protected amount. Check the Max buffer and Keep XLM in funding settings.",
    "INSUFFICIENT_XLM",
  );
  const d = i.receiveAsset;
  const target = targetsBalance(i),
    start = starting(s, i);
  check(start < max, "No room for additional funds.", "RECIPIENT_CAPACITY");
  preflight(s, { ...i, receiveAmount: fmt(start + 1n) });
  const ready = spendable(s, i);
  const room = s.recipient[d].room;
  const existing = target ? 0n : min(room, ready[d]);
  const exact = (n: bigint) => ({ ...i, receiveAmount: fmt(n) });
  const sources = coins.filter((c) => c !== d && ready[c] > 0n);
  const direct = () =>
    route(s, exact(existing), prices, lookup) as Promise<Plan>;
  if (
    existing &&
    (existing === room ||
      !sources.length ||
      (i.mode === "single" && !s.funds[d].room))
  )
    return direct();
  if (!sources.length) checkFunding(s, exact(start + 1n));
  const r = await prices();
  const cache = new Map<string, Promise<Route[]>>();
  const read: Lookup = (c, n, kind) => {
    const key = c + kind + n;
    if (!cache.has(key)) cache.set(key, lookup(c, n, kind));
    return cache.get(key)!;
  };
  const probes = new Map<string, Promise<Leg[]>>();
  async function probe(c: Coin, budget: bigint) {
    const legs: Leg[] = [];
    // Thin books may only serve a smaller size. Keep alternative paths for
    // cases where the best price would reuse another leg's market.
    const sizesToProbe = new Set([budget, budget / 2n, budget / 4n]);
    const conservative =
      (budget * 10000n) / (10000n + BigInt(i.maxSlippageBps));
    for (const n of sizesToProbe) {
      if (!n) break;
      const options = (await read(c, n, "send")).filter(
        (q) => q.cost === n && q.out > 0n && sane(r, c, d, n, q.out),
      );
      if (!options.length) continue;
      const targets = new Set<bigint>();
      // Allow two extra basis points for age and rounding between the two lookups.
      const fallback = min(
        room,
        (options.reduce((a, b) => (a > b.out ? a : b.out), 0n) *
          min(n, conservative)) /
          n,
      );
      if (fallback) targets.add(fallback);
      for (const q of options) {
        const bps = Math.min(
          tolerance([c, ...q.path, d], i.maxSlippageBps),
          quoteTolerance(s, i, r, c, q) + 2,
        );
        const safe = min(n, (budget * 10000n + 9999n) / (10000n + BigInt(bps)));
        const out = min(room, (q.out * safe) / n);
        if (out) targets.add(out);
      }
      // Include a direct alternative even if it is dearer than the best path.
      const sorted = [...targets].sort((a, b) => (a > b ? -1 : 1));
      const sizes = [...new Set([sorted[0], sorted.at(-1)])].filter(
        (x): x is bigint => !!x,
      );
      await Promise.all(
        sizes.map(async (out) => {
          for (const q of await read(c, out, "receive")) {
            if (q.out !== out || q.cost > budget || !sane(r, c, d, q.cost, out))
              continue;
            const bps = quoteTolerance(s, i, r, c, q);
            const cap = ceiling(q.cost, bps);
            if (cap > budget || !sane(r, c, d, cap, out)) continue;
            legs.push({
              coin: c,
              estimate: fmt(q.cost),
              cap: fmt(cap),
              bps,
              path: q.path,
              output: fmt(out),
            });
          }
        }),
      );
      if (legs.length) break;
    }
    return legs;
  }
  let best: Plan | undefined;
  let clipped = 0n;
  for (let count = 1; count <= sources.length + 1; count++) {
    if (s.funds.XLM.free < s.fee * BigInt(count) + units(i.protect.XLM ?? "0"))
      break;
    const free = spendable(s, i, count);
    const held =
      target || (i.mode === "direct" && count === 1) ? 0n : min(room, free[d]);
    const overhead = Number(!target && (i.mode === "single" || held > 0n));
    const swaps = count - overhead;
    if (swaps < 1 || swaps > sources.length) continue;
    const options = await Promise.all(
      sources.map((c) => {
        const key = c + free[c];
        if (!probes.has(key)) probes.set(key, probe(c, free[c]));
        return probes.get(key)!;
      }),
    );
    const baseOutput = start + held - feeInOutput(i, s.fee * BigInt(count));
    const limit = min(room - held, i.mode === "single" ? s.funds[d].room : max);
    function combine(index: number, legs: Leg[], used: string[], sum: bigint) {
      if (legs.length === swaps) {
        if (sum > limit) {
          if (baseOutput + limit > start && baseOutput + limit > clipped)
            clipped = baseOutput + limit;
          return;
        }
        const total = baseOutput + sum;
        if (target && total <= start) return;
        if (
          total <= existing ||
          (best && total <= units(best.intent.receiveAmount))
        )
          return;
        const fixed: Leg[] = held
          ? [
              {
                coin: d,
                estimate: fmt(held),
                cap: fmt(held),
                output: fmt(held),
                path: [],
                bps: 0,
              },
            ]
          : [];
        best = {
          ...(target ? { startingBalance: fmt(start) } : {}),
          intent: exact(total),
          legs: [...fixed, ...legs],
          sequence: s.sequence,
          ledger: s.ledger,
          quoted: now(),
          expires: now() + 75,
          fee: String(s.fee * BigInt(count)),
        };
        return;
      }
      for (let j = index; j < options.length; j++)
        for (const leg of options[j]) {
          const pairs = edges([leg.coin, ...leg.path, d]);
          if (!pairs.some((p) => used.includes(p)))
            combine(
              j + 1,
              [...legs, leg],
              [...used, ...pairs],
              sum + units(leg.output),
            );
        }
    }
    combine(0, [], [], 0n);
  }
  if (lookup.incomplete) throw Error("Market data incomplete.");
  if (clipped > (best ? units(best.intent.receiveAmount) : existing)) {
    try {
      return (await route(s, exact(clipped), async () => r, read)) as Plan;
    } catch (e) {
      if (!(e instanceof PaymentError) || (!best && !existing)) throw e;
    }
  }
  if (!best) {
    if (existing) return direct();
    checkFunding(s, exact(start + 1n), r);
    throw new PaymentError(
      "No safe maximum found. Try a smaller amount.",
      "NO_SAFE_ROUTE",
    );
  }
  guard(best, s, r);
  return best;
}
