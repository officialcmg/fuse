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
export function spendable(s: Snapshot, i: Intent, ops = 4) {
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
    free = spendable(s, i),
    due = units(i.receiveAmount);
  if (!capacity) preflight(s, i);
  const direct = min(free[d], due);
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
  const sources = coins.filter((c) => c !== d && free[c] > 0n);
  const r = await prices();
  const caps = await Promise.all(
    sources.map(async (c) => {
      const budget = (free[c] * 10000n) / (10000n + BigInt(i.maxSlippageBps));
      const n = capacity
        ? budget
        : min(budget, ((due - direct) * r[d] * 104n) / (100n * r[c]) + 1n);
      const routes = n ? await lookup(c, n, "send") : [];
      const safe = routes.filter((q) => sane(r, c, d, q.cost, q.out));
      return { c, limit: safe.reduce((m, q) => (q.out > m ? q.out : m), 0n) };
    }),
  );
  if (capacity)
    return fmt(min(max, free[d] + caps.reduce((v, x) => v + x.limit, 0n)));
  const cache = new Map<string, Promise<Route[]>>();
  const candidates = await Promise.all(
    orders(caps.filter((x) => x.limit)).map(async (order) => {
      let need = due - direct,
        score = 0n;
      const legs = [...fixed],
        used = new Set<string>();
      for (const { c, limit } of order) {
        if (!need) break;
        const n = min(limit, need),
          key = c + ":" + n;
        if (!cache.has(key)) cache.set(key, lookup(c, n, "receive"));
        for (const q of await cache.get(key)!) {
          const path = [c, ...q.path, d],
            bps = tolerance(path, i.maxSlippageBps),
            cap = ceiling(q.cost, bps);
          const pairs = path
            .slice(1)
            .map((a, j) => [a, path[j]].sort().join("/"));
          if (
            q.out !== n ||
            cap > free[c] ||
            pairs.some((k) => used.has(k)) ||
            !sane(r, c, d, q.cost, n) ||
            !sane(r, c, d, cap, n)
          )
            continue;
          pairs.forEach((k) => used.add(k));
          legs.push({
            coin: c,
            path: q.path,
            bps,
            cap: fmt(cap),
            estimate: fmt(q.cost),
            output: fmt(n),
          });
          score += q.cost * r[c] + s.fee * r.XLM;
          need -= n;
          break;
        }
      }
      return need ? null : { legs, score };
    }),
  );
  const best = candidates
    .filter((x) => x !== null)
    .sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : 0))[0];
  check(
    best,
    "No safe route. Check available balances, price limits or try a smaller payment.",
  );
  return finish(best.legs, r);
}
