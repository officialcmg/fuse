import {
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
import { Networks } from "@stellar/stellar-sdk";
export const horizon = "https://horizon.stellar.org";
async function read(url: string, missing = false) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(6500),
    cache: "no-store",
    redirect: "error",
  });
  if (missing && res.status === 404) return null;
  check(res.ok, "Network data unavailable. Try again shortly.");
  return (await res.json()) as any;
}
export const query = (path: string, missing = false) =>
  read(horizon + path, missing);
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
  check(now() - at <= 20 && at <= now() + 5, "Stale ledger.");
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
export function portfolio(a: any, reserve: bigint) {
  const locked =
    reserve * BigInt(2 + a.subentry_count + a.num_sponsoring - a.num_sponsored);
  return table((c) => {
    const b = a.balances.find((v: any) => identify(v) === c);
    if (!b) return { enabled: false, free: 0n, room: 0n };
    const n = units(b.balance);
    return {
      enabled: c === "XLM" || b.is_authorized === true,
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
  );
  if (sign)
    check(
      a.signers.some(
        (x: any) =>
          x.key === address &&
          x.weight >= Math.max(1, a.thresholds.med_threshold),
      ),
      "A single master signer is required.",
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
    );
    if (c === "USDC" || c === "PYUSD")
      for (const v of [usd, other])
        check(
          v * 100n >= scale * 99n && v * 100n <= scale * 101n,
          "Stablecoin outside peg.",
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
  return cached.value;
}
import { fmt } from "@fuse/core";
export function paths(d: Coin): Lookup {
  return async (c, n, kind) => {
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
    const data = await query(endpoint).catch(async () => {
      await ledger(true);
      return backup(endpoint);
    });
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
    return routes.sort(
      (x, y) =>
        Number(send ? y.out - x.out : x.cost - y.cost) ||
        x.path.length - y.path.length,
    );
  };
}
