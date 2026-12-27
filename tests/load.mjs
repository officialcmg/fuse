import { Keypair, TransactionBuilder, Networks } from "@stellar/stellar-sdk";
import { issuers, coins } from "@fuse/core";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
const request = globalThis.fetch;
const stress = process.argv.includes("--relay");
let posting = 0,
  peakPosts = 0;
let active = 0,
  peak = 0,
  calls = 0,
  relays = 0,
  network = 0;
const included = new Map();
const asset = (c) =>
  c === "XLM"
    ? { asset_type: "native" }
    : {
        asset_code: c,
        asset_issuer: issuers[c],
        asset_type: c === "PYUSD" ? "credit_alphanum12" : "credit_alphanum4",
      };
globalThis.fetch = async (address, opts) => {
  const u = new URL(address),
    p = u.pathname,
    q = u.searchParams;
  calls++;
  if (u.hostname === "horizon.stellar.org") network++;
  peak = Math.max(peak, ++active);
  const postingNow = opts?.method === "POST";
  if (postingNow) peakPosts = Math.max(peakPosts, ++posting);
  await sleep(postingNow ? (stress ? 4000 : 600) : stress ? 150 : 50);
  if (postingNow) posting--;
  active--;
  const json = Response.json.bind(Response),
    records = (...rows) => json({ _embedded: { records: rows } });
  if (u.hostname === "api.coinbase.com")
    return json({
      data: { rates: Object.fromEntries(coins.map((c) => [c, "1"])) },
    });
  if (u.hostname === "api.kraken.com")
    return json({
      result: Object.fromEntries(
        ["XXLMZUSD", "USDCUSD", "ZEURZUSD", "PYUSDUSD"].map((c) => [
          c,
          { c: ["1"] },
        ]),
      ),
    });
  if (p === "/ledgers")
    return records({
      sequence: 44 + group,
      closed_at: new Date().toISOString(),
      base_reserve_in_stroops: 5000000,
      base_fee_in_stroops: 100,
    });
  if (p.endsWith("/offers")) return records();
  if (p.startsWith("/accounts/")) {
    const id = p.split("/")[2];
    return json({
      account_id: id,
      signers: [{ key: id, weight: 1 }],
      thresholds: { med_threshold: 1 },
      sequence: "42",
      subentry_count: 3,
      num_sponsored: 0,
      num_sponsoring: 0,
      balances: coins.map((c) => ({
        ...asset(c),
        balance: c === "XLM" ? "6.5" : c === "USDC" ? "3" : "4",
        limit: "5000",
        selling_liabilities: "0",
        buying_liabilities: "0",
        is_authorized: true,
      })),
    });
  }
  if (p.startsWith("/paths/")) {
    const send = p.endsWith("send"),
      c =
        (send
          ? q.get("source_asset_code")
          : q.get("source_assets").split(":")[0]) || "XLM",
      n = q.get(send ? "source_amount" : "destination_amount");
    return records({
      ...asset("USDC"),
      ...Object.fromEntries(
        Object.entries(asset("USDC")).map(([k, v]) => ["destination_" + k, v]),
      ),
      ...Object.fromEntries(
        Object.entries(asset(c === "native" ? "XLM" : c)).map(([k, v]) => [
          "source_" + k,
          v,
        ]),
      ),
      path: [],
      source_amount: n,
      destination_amount: n,
    });
  }
  if (p === "/transactions" && opts.method === "POST") {
    const tx = TransactionBuilder.fromXDR(opts.body.get("tx"), Networks.PUBLIC);
    const hash = Buffer.from(tx.hash()).toString("hex");
    relays++;
    included.set(hash, tx);
    return json({ hash });
  }
  if (p.startsWith("/transactions/")) {
    const hash = p.split("/")[2],
      tx = included.get(hash);
    if (!tx) return new Response(null, { status: 404 });
    if (p.endsWith("/operations"))
      return records(
        ...tx.operations.map((op, i) => ({
          id: String(i + 1),
          type:
            op.type === "payment" ? "payment" : "path_payment_strict_receive",
          amount: op.destAmount ?? op.amount,
          asset_code: op.destAsset?.code ?? op.asset?.code,
          source_asset_code: op.sendAsset?.code,
          source_amount: op.destAmount,
          to: op.destination,
        })),
      );
    return json({
      hash,
      successful: true,
      ledger: 45,
      created_at: new Date().toISOString(),
      operation_count: tx.operations.length,
      fee_charged: "100",
    });
  }
  throw Error(p);
};
console.info = () => {};
process.env.DATABASE_URL =
  "postgres://postgres:fuse-local@127.0.0.1:18574/postgres";
process.env.PORT = "18585";
delete process.env.REDIS_URL;
if (process.env.TEST_REDIS === "1")
  process.env.REDIS_URL = "redis://127.0.0.1:18586/14";
const api = await import("../apps/api/main.ts");
const destination = Keypair.random().publicKey();
let group = 0;
async function run(n, kind) {
  const g = ++group;
  const keys = Array.from({ length: n }, () => Keypair.random());
  const counts = {},
    times = [];
  peakPosts = peak = calls = network = relays = 0;
  const batch = performance.now();
  await Promise.all(
    keys.map(async (key, j) => {
      const ip = "192.0." + g + "." + (kind === "shared" ? 1 : j + 1);
      const post = async (path, body) => {
        const r = await request("http://127.0.0.1:18585/v1/" + path, {
          method: "POST",
          signal: AbortSignal.timeout(24000),
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": ip,
          },
          body: JSON.stringify(body),
        });
        const x = await r.json();
        if (!r.ok) throw Error(r.status + " " + x.error);
        return x;
      };
      const start = performance.now();
      let outcome = "ok";
      try {
        const multi = kind === "multi" || kind === "varied";
        const q = await post("quotes", {
          source: key.publicKey(),
          destination: stress ? Keypair.random().publicKey() : destination,
          receiveAmount:
            kind === "varied" ? String(14 + j / 1000) : multi ? "14" : "2",
          receiveAsset: multi ? "USDC" : "XLM",
        });
        assert.equal(q.plan.legs.length, multi ? 4 : 1);
        if (kind === "full" || stress) {
          const { xdr } = await post("build", { id: q.id });
          const t = TransactionBuilder.fromXDR(xdr, Networks.PUBLIC);
          t.sign(key);
          const result = await post("submit", { id: q.id, xdr: t.toXDR() });
          assert.equal(result.hash, q.hash);
          assert.equal(result.status, "confirmed");
          assert.equal(result.receipt.debits.length, q.plan.legs.length);
        }
        times.push(performance.now() - start);
      } catch (e) {
        outcome = e.message.slice(0, 65);
      }
      counts[outcome] = (counts[outcome] || 0) + 1;
    }),
  );
  times.sort((a, b) => a - b);
  console.log({
    kind,
    n,
    counts,
    total: Math.round(performance.now() - batch),
    p95: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
    network,
    peak,
    relays,
    peakPosts,
  });
  assert.equal(counts.ok, n);
  assert.ok(peak <= 76);
  assert.ok(peakPosts <= 32);
  if (kind === "multi") assert.ok(network <= n * 2 + 100);
  if (kind === "full" || stress) assert.equal(relays, n);
}
try {
  const { redis } = await import("../apps/api/traffic.ts");
  if (redis) {
    if (redis.status !== "ready")
      await new Promise((resolve, reject) =>
        redis.once("ready", resolve).once("error", reject),
      );
    assert.equal(await redis.ping(), "PONG");
  }
  if (stress) {
    for (const n of [50, 100]) await run(n, "varied");
  } else {
    await run(20, "shared");
    for (const n of [10, 50, 100]) await run(n, "multi");
    if (redis) {
      assert.ok((await redis.keys("fuse:rate:*")).length);
      assert.ok((await redis.keys("fuse:market:*")).length);
    }
    await run(50, "varied");
    await run(100, "full");
    const body = JSON.stringify({
      source: Keypair.random().publicKey(),
      destination,
      receiveAmount: "2",
      receiveAsset: "XLM",
    });
    const quote = (extra = {}, endpoint = "quotes") =>
      request("http://127.0.0.1:18585/v1/" + endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...extra },
        body,
      });
    const burst = await Promise.all(Array.from({ length: 12 }, () => quote()));
    assert.ok(burst.every((r) => r.ok));
    const blocked = await quote({}, "capacity");
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);
    assert.equal((await quote({ "x-api-key": "fake" })).status, 401);
    const { createRequire } = await import("node:module");
    const sql = createRequire(
      new URL("../apps/api/package.json", import.meta.url),
    )("postgres")(process.env.DATABASE_URL);
    const { createHash, randomUUID } = await import("node:crypto");
    const key = randomUUID(),
      digest = createHash("sha256").update(key).digest("hex");
    try {
      await sql`insert into developers(key_digest) values(${digest})`;
      assert.equal((await quote({ "x-api-key": key })).status, 200);
    } finally {
      await sql`delete from developers where key_digest=${digest}`;
      await sql.end();
    }
  }
} finally {
  await api.shutdown();
}
