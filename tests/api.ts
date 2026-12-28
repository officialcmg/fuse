// Isolated HTTP test. All external fetch calls terminate in this process.
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import assert from "node:assert/strict";
import { issuers, verify } from "@fuse/core";
import { createRequire } from "node:module";
import { now } from "../apps/api/router.ts";
const key = Keypair.random(),
  source = key.publicKey(),
  destination = Keypair.random().publicKey();
const request = globalThis.fetch;
const clock = Date.now;
let offset = 0;
Date.now = () => clock() + offset;
const selfAccount = Keypair.random().publicKey();
const receiver = Keypair.random();
let poolsUnavailable = true;
let posts = 0,
  sequence = "43",
  included = false;
process.env.PORT = "18577";
process.env.DATABASE_URL =
  "postgres://postgres:fuse-local@127.0.0.1:18574/postgres";
globalThis.fetch = async (url, opts) => {
  const path = new URL(String(url)).pathname;
  if (path === "/v2/exchange-rates")
    return Response.json({
      data: { rates: { USDC: "1", EURC: "1", XLM: "1", PYUSD: "1" } },
    });
  if (path === "/0/public/Ticker")
    return Response.json({
      result: Object.fromEntries(
        ["USDCUSD", "ZEURZUSD", "XXLMZUSD", "PYUSDUSD"].map((k) => [
          k,
          { c: ["1"] },
        ]),
      ),
    });
  if (path.startsWith("/paths/")) {
    const q = new URL(String(url)).searchParams;
    if (
      q.get("destination_asset_code") === "EURC" ||
      q.get("destination_assets")?.startsWith("EURC:")
    ) {
      const n = q.get("destination_amount") ?? q.get("source_amount");
      return Response.json({
        _embedded: {
          records: [
            {
              source_asset_type: "native",
              source_amount: n,
              destination_amount: n,
              destination_asset_type: "credit_alphanum4",
              destination_asset_code: "EURC",
              destination_asset_issuer: issuers.EURC,
              path: [],
            },
          ],
        },
      });
    }
  }
  if (path.endsWith("/offers") || path.startsWith("/paths/"))
    return Response.json({ _embedded: { records: [] } });
  if (path.startsWith("/liquidity_pools/"))
    return new Response(null, { status: poolsUnavailable ? 503 : 404 });
  if (path === "/")
    return Response.json({ network_passphrase: Networks.PUBLIC });
  if (path === "/ledgers")
    return Response.json({
      _embedded: {
        records: [
          {
            sequence: 1,
            closed_at: new Date(now() * 1000).toISOString(),
            base_reserve_in_stroops: 5000000,
            base_fee_in_stroops: 100,
          },
        ],
      },
    });
  if (path.startsWith("/accounts/")) {
    const address = path.split("/")[2];
    return Response.json({
      account_id: address,
      signers: [{ key: address, weight: 1 }],
      thresholds: { med_threshold: 1 },
      sequence,
      subentry_count: 0,
      num_sponsored: 0,
      num_sponsoring: 0,
      balances: [
        ...(address === selfAccount
          ? [
              {
                asset_type: "credit_alphanum4",
                asset_code: "EURC",
                asset_issuer: issuers.EURC,
                balance: "3",
                limit: "10",
                selling_liabilities: "0",
                buying_liabilities: "0",
                is_authorized: true,
              },
            ]
          : []),
        {
          asset_type: "native",
          balance: "100",
          buying_liabilities: "0",
          selling_liabilities: "0",
        },
      ],
    });
  }
  if (path === "/transactions" && opts?.method === "POST") {
    posts++;
    throw Error("timeout");
  }
  if (path.endsWith("/operations"))
    return Response.json({
      _embedded: {
        records: [{ id: "1", type: "payment", amount: "2", to: destination }],
      },
    });
  if (path.startsWith("/transactions/"))
    return included
      ? Response.json({
          successful: true,
          hash: path.split("/")[2],
          ledger: 8,
          operation_count: 1,
          fee_charged: "100",
        })
      : new Response("", { status: 404 });
  throw Error("Unexpected provider");
};
let api = await import("../apps/api/main.ts");
async function call(path: string, data?: unknown, expected = 200) {
  const r = await request(
    "http://127.0.0.1:18577/v1/" + path,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {},
  );
  const x = await r.json();
  assert.equal(r.status, expected, JSON.stringify(x));
  return x;
}
try {
  const wallet = await call("balances/" + source);
  assert.equal(wallet.reserve.total, "1.0000000");
  assert.deepEqual(wallet.reserve.trustlines, []);
  assert.equal(
    wallet.balances.find((b: any) => b.coin === "XLM").available,
    "99.0000000",
  );
  assert.deepEqual((await call("prices")).usd, {
    XLM: "1.0000000",
    EURC: "1.0000000",
    USDC: "1.0000000",
    PYUSD: "1.0000000",
  });
  const intent = {
    source,
    destination,
    receiveAmount: "2",
    receiveAsset: "XLM",
  };
  await call("quotes/max", intent, 400);
  const maximum = await call("quotes/max", {
    source,
    destination,
    receiveAsset: "XLM",
  });
  assert.equal(maximum.plan.intent.receiveAmount, "98.9899000");
  assert.equal(maximum.plan.intent.protect.XLM, "0.01");
  const settings = { source, destination, receiveAsset: "XLM" };
  for (const bad of ["-1", "0.00000001", "", null, 0.1])
    await call("quotes/max", { ...settings, xlmBuffer: bad }, 400);
  await call("quotes", { ...intent, xlmBuffer: "1" }, 400);
  const disabled = await call("quotes/max", { ...settings, xlmBuffer: "0" });
  assert.equal(disabled.plan.intent.receiveAmount, "98.9999000");
  const custom = await call("quotes/max", {
    ...settings,
    xlmBuffer: "2",
    protect: { XLM: "1" },
  });
  assert.equal(custom.plan.intent.receiveAmount, "96.9999000");
  assert.equal(custom.plan.intent.protect.XLM, "2");
  assert.equal(
    (await call("quotes/max", { ...settings, xlmBuffer: "99" }, 422)).code,
    "INSUFFICIENT_XLM",
  );

  assert.equal(maximum.plan.fee, "1000");
  assert.equal((await call("build", { id: maximum.id })).hash, maximum.hash);
  const self = {
    source: selfAccount,
    destination: selfAccount,
    receiveAsset: "EURC",
    maxSlippageBps: 0,
  };
  const fixed = await call("quotes", { ...self, receiveAmount: "5" });
  assert.equal(fixed.plan.startingBalance, "3.0000000");
  assert.equal(fixed.plan.legs[0].output, "2.0000000");
  const built = await call("build", { id: fixed.id });
  assert.equal(
    verify(built.xdr, fixed.plan, fixed.plan.intent).operations.length,
    1,
  );
  const selfMax = await call("quotes/max", self);
  assert.equal(selfMax.plan.intent.receiveAmount, "10.0000000");
  assert.equal(selfMax.plan.legs[0].output, "7.0000000");
  assert.equal(
    (await call("quotes", { ...self, receiveAmount: "3" }, 422)).code,
    "TARGET_ALREADY_MET",
  );
  const simulation = {
    balances: { USDC: "8", XLM: "50", EURC: "5", PYUSD: "6" },
    receiveAsset: "USDC",
    receiveAmount: "5",
  };
  const shortfall = await call(
    "demo",
    { ...simulation, receiveAmount: "100" },
    422,
  );
  assert.equal(shortfall.code, "INSUFFICIENT_FUNDS");
  assert.equal(typeof shortfall.error, "string");
  assert.deepEqual(Object.keys(shortfall).sort(), ["code", "error"]);
  assert.equal(
    (
      await call(
        "demo",
        {
          ...simulation,
          receiveAmount: "12",
          balances: { ...simulation.balances, EURC: "0", PYUSD: "0" },
        },
        503,
      )
    ).code,
    "SERVICE_UNAVAILABLE",
  );
  poolsUnavailable = false;
  assert.equal(
    (await call("demo", { ...simulation, receiveAmount: "12" }, 422)).code,
    "NO_LIQUIDITY_FOUND",
  );
  assert.equal(
    (await call("quotes", { ...intent, receiveAmount: "105" }, 422)).code,
    "INSUFFICIENT_FUNDS",
  );
  assert.equal(
    (await call("quotes", { ...intent, protect: { XLM: "99" } }, 422)).code,
    "INSUFFICIENT_XLM",
  );
  assert.equal(
    (await call("quotes", { ...intent, protect: { XLM: "98" } }, 422)).code,
    "FUNDING_RESTRICTED",
  );
  assert.equal(
    (await call("quotes", { ...intent, receiveAsset: "USDC" }, 422)).code,
    "RECIPIENT_ASSET_DISABLED",
  );
  const demo = await call("demo", simulation);
  assert.deepEqual(Object.keys(demo).sort(), [
    "expires",
    "feeXLM",
    "ledger",
    "legs",
    "quoted",
    "receiveAmount",
    "receiveAsset",
    "simulation",
  ]);
  assert.equal(demo.simulation, true);
  assert.equal(demo.legs[0].output, "5.0000000");
  await call("build", demo, 400);
  await call("submit", demo, 400);
  await call("demo", { ...simulation, source }, 400);
  await call("demo", { ...simulation, balances: { USDC: "1" } }, 400);
  for (const receiveAmount of ["0", "-1", "1.00000001", "1e4", "1000000"])
    await call("demo", { ...simulation, receiveAmount }, 400);
  await call(
    "demo",
    { ...simulation, balances: { ...simulation.balances, XLM: "0" } },
    422,
  );
  assert.equal(posts, 0);
  const setupIntent = {
    owner: receiver.publicKey(),
    payer: source,
    coin: "USDC",
  };
  const setup = await call("setup", setupIntent);
  const trust = TransactionBuilder.fromXDR(setup.xdr, Networks.PUBLIC);
  trust.sign(key);
  const setupBody = {
    intent: setupIntent,
    details: setup.details,
    reserve: setup.reserve,
  };
  await call("setup/verify", { ...setupBody, xdr: trust.toXDR() }, 422);
  trust.sign(receiver);
  await call("setup/verify", { ...setupBody, xdr: trust.toXDR() });
  await call(
    "setup/verify",
    { ...setupBody, xdr: trust.toXDR(), reserve: "0" },
    422,
  );
  const { id, plan, hash } = await call("quotes", intent);
  sequence = "44";
  assert.equal((await call("build", { id }, 422)).code, "SEQUENCE_CHANGED");
  sequence = "43";
  const { xdr } = await call("build", { id });
  verify(xdr, plan, plan.intent);
  await call("submit", { id, xdr }, 422);
  const t = TransactionBuilder.fromXDR(xdr, Networks.PUBLIC);
  t.sign(key);
  const signed = { id, xdr: t.toXDR() };
  await Promise.all([call("submit", signed), call("submit", signed)]);
  assert.equal(posts, 1);
  // Recreate the service with no in-memory state after losing the relay response.
  await api.shutdown();
  api = await import("../apps/api/main.ts" + "?restarted=1");
  assert.equal((await call("status/" + hash)).status, "pending");
  await call("quotes", { ...intent, receiveAmount: "3" }, 422);
  await call("submit", { ...signed, retry: true });
  assert.equal(posts, 1);
  offset = 16000;
  assert.equal((await call("status/" + hash)).status, "unknown");
  await Promise.all([
    call("submit", { ...signed, retry: true }),
    call("submit", { ...signed, retry: true }),
  ]);
  assert.equal(posts, 2);
  included = true;
  const status = await call("status/" + hash);
  assert.equal(status.status, "confirmed");
  assert.equal(status.receipt.operations[0].debit, "2");
  await call("submit", signed);
  assert.equal(posts, 2);
  included = false;
  const next = await call("quotes", { ...intent, receiveAmount: "3" });
  const tx = TransactionBuilder.fromXDR(
    (await call("build", { id: next.id })).xdr,
    Networks.PUBLIC,
  );
  tx.sign(key);
  const second = { id: next.id, xdr: tx.toXDR() };
  await call("submit", second);
  offset += 110000;
  assert.equal((await call("status/" + next.hash)).status, "expired");
  assert.equal(
    (await call("submit", { ...second, retry: true })).status,
    "expired",
  );
  assert.equal(posts, 3);
  // A poll during a slow POST must not downgrade its eventual receipt.
  sequence = "45";
  const third = await call("quotes", intent);
  const slow = TransactionBuilder.fromXDR(
    (await call("build", { id: third.id })).xdr,
    Networks.PUBLIC,
  );
  slow.sign(key);
  const provider = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (opts?.method !== "POST") return provider(url, opts);
    const early = await call("status/" + third.hash);
    assert.equal(early.status, "pending");
    offset += 16000;
    assert.equal((await call("status/" + third.hash)).status, "unknown");
    included = true;
    return Response.json({ hash: third.hash });
  };
  const result = await call("submit", { id: third.id, xdr: slow.toXDR() });
  assert.equal(result.status, "confirmed");
  assert.equal(result.receipt.ledger, 8);
  await call("status/" + "f".repeat(64), undefined, 404);
  const db = createRequire(new URL("../apps/api/main.ts", import.meta.url))(
    "postgres",
  )(process.env.DATABASE_URL);
  try {
    const hashes = Array.from({ length: 16 }, (_, j) =>
      (j + 1).toString(16).padStart(64, "0"),
    );
    for (const [j, h] of hashes.entries()) {
      await db`insert into payments(id,hash,source,plan,status,expires,attempted_at) values(gen_random_uuid(),${h},${h},${db.json(plan)},'pending',${now() + j + 50},${now()})`;
    }
    let opsMode = "offline";
    globalThis.fetch = async (url, opts) => {
      const path = new URL(String(url)).pathname;
      if (hashes.slice(0, 15).some((h) => path.endsWith(h)))
        throw Error("deferred");
      if (path.endsWith("/operations")) {
        if (opsMode === "offline") throw Error("offline");
        if (opsMode === "invalid")
          return Response.json({
            _embedded: {
              records: [{ type: "payment", amount: "3", to: destination }],
            },
          });
      }
      return provider(url, opts);
    };
    await api.reconcileBatch();
    assert.equal(
      (await db`select * from payments where deferrals=1`).length,
      15,
    );
    await api.reconcileBatch();
    const h = hashes[15];
    const [known] = await db`select * from payments where hash=${h}`;
    assert.equal(known.status, "confirmed");
    assert(known.receipt.error);
    opsMode = "invalid";
    const partial = await call("status/" + h);
    assert.equal(partial.status, "confirmed");
    assert(partial.receipt.error);
    assert.deepEqual(partial.receipt.operations, []);
    assert.equal(
      (await call("submit", { id: known.id, xdr: signed.xdr, retry: true }))
        .status,
      "confirmed",
    );
    assert.equal(posts, 3);
    opsMode = "ready";
    const recovered = await call("status/" + h);
    assert.equal(recovered.receipt.error, undefined);
    assert.equal(recovered.receipt.operations[0].debit, "2");
  } finally {
    await db`delete from payments where source=hash`;
    await db.end();
  }
  console.log(
    "HTTP, signature, sequence race, duplicate, timeout and receipt passed",
  );
} finally {
  await api.shutdown();
}
