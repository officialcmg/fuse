// Isolated HTTP test. All external fetch calls terminate in this process.
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import assert from "node:assert/strict";
import { verify } from "@fuse/core";
import { now } from "../apps/api/router.ts";
const key = Keypair.random(),
  source = key.publicKey(),
  destination = Keypair.random().publicKey();
const request = globalThis.fetch;
const clock = Date.now;
let offset = 0;
Date.now = () => clock() + offset;
const receiver = Keypair.random();
let posts = 0,
  sequence = "43",
  included = false;
process.env.PORT = "18577";
process.env.DATABASE_URL =
  "postgres://postgres:fuse-local@127.0.0.1:18574/postgres";
globalThis.fetch = async (url, opts) => {
  const path = new URL(String(url)).pathname;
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
  const intent = {
    source,
    destination,
    receiveAmount: "2",
    receiveAsset: "XLM",
  };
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
  await call("build", { id }, 422);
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
  console.log(
    "HTTP, signature, sequence race, duplicate, timeout and receipt passed",
  );
} finally {
  await api.shutdown();
}
