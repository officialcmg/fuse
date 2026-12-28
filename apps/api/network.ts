import { upstream, shared, Busy, Overloaded, quoting } from "./traffic.ts";
import {
  asset,
  base,
  check,
  coins,
  issuers,
  scale,
  units,
  max,
  positive,
  type Intent,
  type Coin,
} from "@fuse/core";
import {
  observe,
  now,
  table,
  type Rates,
  type Lookup,
  type Route,
} from "./router.ts";
import { Asset, LiquidityPoolAsset, Networks } from "@stellar/stellar-sdk";
export const horizon = "https://horizon.stellar.org";
async function read(url: string, missing = false) {
  const load = () =>
    upstream(url, async (res) => {
      if (missing && res.status === 404) return null;
      if (!res.ok) throw new Busy();
      return (await res.json()) as any;
    });
  // Path sharing includes the ledger in its outer key.
  return url.includes("/paths/") ? load() : shared("read:" + url, load);
}
export const query = (path: string, missing = false) =>
  read(horizon + path, missing).catch(async (err) => {
    // Discovery can fail over. Settlement and absence checks stay provider-specific.
    if (!quoting.getStore() || err instanceof Overloaded) throw err;
    if (path.startsWith("/ledgers?")) return backup(path);
    if (!path.startsWith("/accounts/")) throw err;
    await ledger(true);
    return backup(path);
  });
const secondary = "https://horizon.stellar.lobstr.co";
let checkedUntil = 0;
async function backup(path: string) {
  if (now() >= checkedUntil) {
    check(
      (await read(secondary + "/")).network_passphrase === Networks.PUBLIC,
      "Incorrect secondary network.",
    );
    checkedUntil = now() + 60;
  }
  return read(secondary + path, true);
}
export async function absentAfter(hash: string, expires: number) {
  const copy = await ledger(true);
  return (
    copy.at > expires + 5 && (await backup("/transactions/" + hash)) === null
  );
}
export async function ledger(alternate = false) {
  const l = (await (alternate ? backup : query)("/ledgers?order=desc&limit=1"))
    ._embedded.records[0];
  const at = Math.floor(Date.parse(l.closed_at) / 1000);
  check(now() - at <= 20 && at <= now() + 5, "Stale ledger.", "STALE_LEDGER");
  return {
    ledger: l.sequence as number,
    at,
    reserve: BigInt(l.base_reserve_in_stroops),
    fee: BigInt(Math.max(1000, l.base_fee_in_stroops)),
  };
}
function identify(a: any) {
  return coins.find((c) =>
    c === "XLM"
      ? a.asset_type === "native"
      : a.asset_code === c && a.asset_issuer === issuers[c],
  );
}
function minimumBalance(a: any, reserve: bigint) {
  return (
    reserve * BigInt(2 + a.subentry_count + a.num_sponsoring - a.num_sponsored)
  );
}

export function reserveDetails(a: any, reserve: bigint) {
  const trustlines = coins.filter(
    (coin) =>
      coin !== "XLM" && a.balances.some((b: any) => identify(b) === coin),
  );
  const native = a.balances.find((b: any) => b.asset_type === "native");
  return {
    total: fmt(minimumBalance(a, reserve)),
    account: fmt(2n * reserve),
    trustlines,
    other: fmt(BigInt(a.subentry_count - trustlines.length) * reserve),
    sponsoring: fmt(BigInt(a.num_sponsoring) * reserve),
    sponsored: fmt(BigInt(a.num_sponsored) * reserve),
    sellingLiabilities: fmt(units(native.selling_liabilities)),
  };
}

export function portfolio(a: any, reserve: bigint) {
  const locked = minimumBalance(a, reserve);
  return table((c) => {
    const b = a.balances.find((v: any) => identify(v) === c);
    if (!b) return { enabled: false, free: 0n, room: 0n };
    const n = units(b.balance);
    return {
      enabled: c === "XLM" || b.is_authorized === true,
      balance: n,
      free: positive(
        n - units(b.selling_liabilities) - (c === "XLM" ? locked : 0n),
      ),
      room: positive(
        (c === "XLM" ? max : units(b.limit)) - n - units(b.buying_liabilities),
      ),
    };
  });
}
export async function account(address: string, sign = false) {
  const a = await query("/accounts/" + address, true);
  check(
    a && a.account_id === address,
    "Account missing. Fund the Stellar account first.",
    "ACCOUNT_NOT_FOUND",
  );
  if (sign)
    check(
      a.signers.some(
        (x: any) =>
          x.key === address &&
          x.weight >= Math.max(1, a.thresholds.med_threshold),
      ),
      "A single master signer is required.",
      "UNSUPPORTED_SIGNER",
    );
  return a;
}
export async function snapshot(i: Intent) {
  const [s, d, l] = await Promise.all([
    account(i.source, true),
    account(base(i.destination)),
    ledger(),
  ]);
  return {
    ...l,
    sequence: String(s.sequence),
    required: d.data?.["config.memo_required"] === "MQ==",
    funds: portfolio(s, l.reserve),
    recipient: portfolio(d, l.reserve),
  };
}
export async function noOffers(address: string) {
  const a = await query("/accounts/" + address + "/offers?limit=1");
  check(
    a._embedded.records.length === 0,
    "Close open offers before converting to prevent self-crossing.",
    "OPEN_OFFERS",
  );
}
function fraction(x: string) {
  check(typeof x === "string" && /^\d+(\.\d+)?$/.test(x), "Invalid price.");
  const [a, b = ""] = x.split(".");
  return [BigInt(a + b), 10n ** BigInt(b.length)];
}
export function references(r: any, k: any) {
  const pair = {
    USDC: "USDCUSD",
    XLM: "XXLMZUSD",
    PYUSD: "PYUSDUSD",
    EURC: "ZEURZUSD",
  };
  return table((c) => {
    const [a, b] = fraction(r[c]),
      [p, q] = fraction(k[pair[c]].c[0]);
    const usd = (b * scale) / a,
      other = (p * scale) / q;
    check(
      usd > 0n && other * 100n >= usd * 98n && other * 100n <= usd * 102n,
      "Price providers disagree.",
      "PRICE_DISAGREEMENT",
    );
    if (c === "USDC" || c === "PYUSD")
      for (const v of [usd, other])
        check(
          v * 100n >= scale * 99n && v * 100n <= scale * 101n,
          "Stablecoin outside peg.",
          "STABLECOIN_DEPEG",
        );
    return (usd + other) / 2n;
  });
}
let cached: { until: number; value: Promise<Rates> } | undefined;
export function prices() {
  if (!cached || cached.until <= now())
    cached = {
      until: now() + 10,
      value: Promise.all([
        read("https://api.coinbase.com/v2/exchange-rates?currency=USD"),
        read(
          "https://api.kraken.com/0/public/Ticker?pair=XLMUSD,USDCUSD,EURUSD,PYUSDUSD",
        ),
      ]).then(([a, b]) => observe(references(a.data.rates, b.result))),
    };
  const current = cached;
  current.value.catch(() => {
    if (cached === current) cached = undefined;
  });
  return current.value;
}
import { fmt } from "@fuse/core";
type Reserves = { input: bigint; output: bigint };
const poolFee = 30;
const bps = 10000n;
const net = bps - BigInt(poolFee);

// Match Stellar Core exchangeWithPool. Round required input up, output down.
// This computes a quote. The separate slippage ceiling still rounds down.
export function poolQuote(
  { input, output }: Reserves,
  n: bigint,
  kind: "send" | "receive",
): Route | null {
  if (input <= 0n || output <= 0n || n <= 0n || output > max || input >= max)
    return null;
  if (kind === "receive" && n >= output) return null;
  const denominator = (output - n) * net;
  const cost =
    kind === "send" ? n : (input * n * bps + denominator - 1n) / denominator;
  if (cost > max - input) return null;
  const out =
    kind === "receive" ? n : (output * n * net) / (input * bps + n * net);
  return out > 0n ? { cost, out, path: [] } : null;
}

async function reserves(
  c: Coin,
  d: Coin,
  minLedger: number,
): Promise<Reserves | null> {
  const a = asset(c),
    b = asset(d);
  const [x, y] = Asset.compare(a, b) < 0 ? [a, b] : [b, a];
  const id = new LiquidityPoolAsset(x, y, poolFee).toString().split(":")[1];
  const url = horizon + "/liquidity_pools/" + id;
  const p = await shared(
    "pool:" + minLedger + ":" + id,
    () =>
      upstream(
        url,
        async (response) => {
          if (response.status === 404) return null;
          const height = Number(response.headers.get("latest-ledger"));
          check(
            response.ok && Number.isSafeInteger(height) && height >= minLedger,
            "Pool data unavailable.",
          );
          return (await response.json()) as any;
        },
        3500,
      ),
    true,
  );
  if (!p) return null;
  check(
    p.id === id &&
      p.type === "constant_product" &&
      p.fee_bp === poolFee &&
      p.reserves?.length === 2 &&
      p.reserves[0].asset === x.toString() &&
      p.reserves[1].asset === y.toString(),
    "Unexpected liquidity pool.",
  );
  const [first, second] = p.reserves.map((v: { amount: string }) =>
    units(v.amount),
  );
  return x === a
    ? { input: first, output: second }
    : { input: second, output: first };
}

export function paths(d: Coin, minLedger = 0): Lookup {
  // One reserve snapshot per pair per request. Build and relay use fresh lookups.
  const pools = new Map<Coin, Promise<Reserves | null>>();
  const lookup: Lookup = async (c, n, kind) => {
    const send = kind === "send",
      a = send ? c : d,
      b = send ? d : c,
      prefix = send ? "source" : "destination";
    const params = new URLSearchParams({
      [prefix + "_asset_type"]:
        a === "XLM"
          ? "native"
          : a.length > 4
            ? "credit_alphanum12"
            : "credit_alphanum4",
      [prefix + "_amount"]: fmt(n),
      [send ? "destination_assets" : "source_assets"]:
        b === "XLM" ? "native" : b + ":" + issuers[b],
    });
    if (a !== "XLM") {
      params.set(prefix + "_asset_code", a);
      params.set(prefix + "_asset_issuer", issuers[a]);
    }
    const endpoint = "/paths/strict-" + kind + "?" + params;
    const data = await shared(
      "path:" + minLedger + ":" + endpoint,
      async () => {
        const result = await query(endpoint).catch(async (err) => {
          if (err instanceof Overloaded) throw err;
          const copy = await ledger(true);
          if (copy.ledger < minLedger) throw new Busy();
          return backup(endpoint);
        });
        if (!Array.isArray(result?._embedded?.records)) throw new Busy();
        return result;
      },
      true,
    );
    const routes: Route[] = [];
    for (const v of data._embedded.records) {
      const match = (s: string, x: Coin) =>
        identify({
          asset_type: v[s + "_asset_type"],
          asset_code: v[s + "_asset_code"],
          asset_issuer: v[s + "_asset_issuer"],
        }) === x;
      const path = v.path.map(identify) as Coin[];
      if (
        !match("source", c) ||
        !match("destination", d) ||
        path.length > 2 ||
        path.some((c) => !c) ||
        new Set([c, ...path, d]).size !== path.length + 2
      )
        continue;
      const cost = units(v.source_amount),
        out = units(v.destination_amount);
      if ((send ? cost : out) === n) routes.push({ cost, out, path });
    }
    // The path finder may omit a direct market when multi-hop paths are cheaper.
    // A direct pool can avoid a market already used by another funding leg.
    if (!routes.some((q) => q.path.length === 0)) {
      if (!pools.has(c))
        pools.set(
          c,
          reserves(c, d, minLedger).catch(() => {
            // A valid alternative may still work. Otherwise this is incomplete
            // data, not evidence of a liquidity shortage.
            lookup.incomplete = true;
            console.warn("Direct pool lookup unavailable");
            return null;
          }),
        );
      const pool = await pools.get(c);
      const direct = pool && poolQuote(pool, n, kind);
      if (direct) routes.push(direct);
    }
    return routes.sort(
      (x, y) =>
        Number(send ? y.out - x.out : x.cost - y.cost) ||
        x.path.length - y.path.length,
    );
  };
  return lookup;
}
