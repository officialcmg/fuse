import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  Keypair,
  Networks,
  TransactionBuilder,
  Operation,
  MuxedAccount,
  Account,
} from "@stellar/stellar-sdk";
import {
  input,
  asset,
  build,
  fmt,
  units,
  max,
  ceiling,
  verify,
  type Plan,
  validate,
} from "@fuse/core";
import { route, guard, now, table, type Snapshot } from "../apps/api/router.ts";
import { references } from "../apps/api/network.ts";
const key = Keypair.random(),
  source = key.publicKey(),
  destination = Keypair.random().publicKey();
const intent = input.parse({
  source,
  destination,
  receiveAsset: "USDC",
  receiveAmount: "20",
  exclude: ["PYUSD"],
  memo: "Store 8",
});
function snapshot(): Snapshot {
  const book = () =>
    table((c) => ({
      free: units(c === "USDC" ? "3" : "10"),
      room: units("100"),
      enabled: true,
    }));
  return {
    funds: book(),
    recipient: book(),
    sequence: "12",
    fee: 1000n,
    required: true,
    at: now(),
    ledger: 1,
  };
}
const rates = table(() => 10000000n);
async function plan(s = snapshot(), i = intent) {
  return (await route(
    s,
    i,
    async () => rates,
    async (c, n) => [{ path: [], cost: n, out: n }],
  )) as Plan;
}
test("integer roundtrip and tight caps", () => {
  fc.assert(
    fc.property(
      fc.bigInt({ min: 0n, max }),
      fc.integer({ min: 0, max: 100 }),
      (n, b) => {
        const cap = ceiling(n, b),
          actual = n * (10000n + BigInt(b));
        assert.equal(units(fmt(n)), n);
        assert(cap * 10000n >= actual && (cap - 1n) * 10000n < actual);
      },
    ),
  );
  for (const invalid of [
    "1.00000001",
    "922337203685.4775808",
    "-1",
    "1e1",
    "01",
    " ",
  ])
    assert.throws(() => units(invalid));
});
test("random split payments preserve destination and signer", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 215000000 }),
      fc.boolean(),
      async (n, direct) => {
        const i = {
          ...intent,
          receiveAmount: fmt(BigInt(n)),
          mode: direct ? ("direct" as const) : ("single" as const),
        };
        const p = await plan(snapshot(), i);
        const t = build(p);
        verify(t.toXDR(), p, i);
        t.sign(key);
        verify(t.toXDR(), p, i, true);
        assert.equal(
          p.legs.reduce((acc, l) => acc + units(l.output), 0n),
          BigInt(n),
        );
      },
    ),
    { numRuns: 40 },
  );
});
test("muxed IDs and numeric memos survive signing", async () => {
  const i = {
    ...intent,
    destination: new MuxedAccount(
      new Account(destination, "0"),
      "123",
    ).accountId(),
    memoType: "id" as const,
    memo: "18446744073709551615",
  };
  const p = await plan(snapshot(), i);
  verify(build(p).toXDR(), p, i);
});
test("reject changes, deletions, invalid signatures and network", async () => {
  const p = await plan(),
    t = build(p);
  const bad = TransactionBuilder.cloneFrom(t, { fee: "1000" })
    .addOperation(Operation.changeTrust({ asset: asset("USDC"), limit: "0" }))
    .build();
  assert.throws(() => verify(bad.toXDR(), p, intent));
  assert.throws(() => verify(t.toXDR(), p, { ...intent, memo: "other" }));
  assert.throws(() => verify(t.toXDR(), p, intent, true));
  const wrong = build(p, Networks.TESTNET);
  wrong.sign(key);
  assert.throws(() => verify(wrong.toXDR(), p, intent, true));
  const altered = structuredClone(p);
  altered.legs[1].cap = "100";
  assert.throws(() => validate(altered, intent));
});
test("staleness, sequence, receiving capacity, fees and missing liquidity", async () => {
  const p = await plan();
  assert.throws(() => guard(p, { ...snapshot(), sequence: "13" }, rates));
  assert.throws(() => guard(p, { ...snapshot(), at: now() - 30 }, rates));
  const s = snapshot();
  s.recipient.USDC.room = 1n;
  await assert.rejects(plan(s));
  const t = snapshot();
  t.funds.XLM.free = 0n;
  await assert.rejects(plan(t));
  await assert.rejects(
    route(
      snapshot(),
      intent,
      async () => rates,
      async () => [],
    ),
  );
  await assert.rejects(plan(snapshot(), { ...intent, protect: { EURC: "9" } }));
  await assert.rejects(plan(snapshot(), { ...intent, memo: "" }));
});
test("reject depegs and repeated markets", async () => {
  const k = {
    XXLMZUSD: { c: ["1"] },
    USDCUSD: { c: ["0.95"] },
    ZEURZUSD: { c: ["1"] },
    PYUSDUSD: { c: ["1"] },
  };
  assert.throws(() =>
    references(
      table(() => "1"),
      k,
    ),
  );
  await assert.rejects(
    route(
      snapshot(),
      intent,
      async () => rates,
      async (c, n) => [{ cost: n, out: n, path: ["PYUSD"] }],
    ),
  );
});
import { calibrated } from "../apps/api/router.ts";
test("joint search prefers a cheaper partial allocation and backtracks to a second path", async () => {
  const s = snapshot();
  s.funds.USDC.free = 0n;
  const i = { ...intent, receiveAmount: "10" };
  const p = (await route(
    s,
    i,
    async () => rates,
    async (c, n, kind) => {
      if (kind === "send") return [{ out: n, cost: n, path: [] }];
      const cost = n === units("5") ? n : n + n / 100n;
      return [
        { out: n, cost, path: ["PYUSD"] },
        ...(c === "XLM"
          ? [{ out: n, cost: cost + 100n, path: [] as const }]
          : []),
      ] as any;
    },
  )) as Plan;
  assert.equal(p.legs.length, 2);
  assert(p.legs.every((l) => l.output === fmt(units("5"))));
  assert.deepEqual(p.legs.find((l) => l.coin === "XLM")?.path, []);
});
test("capacity cannot double count the shared PYUSD/USDC book", async () => {
  const amount = await route(
    snapshot(),
    intent,
    async () => rates,
    async (c, n) => [{ out: n, cost: n, path: ["PYUSD"] }],
    true,
  );
  assert(
    typeof amount === "string" &&
      units(amount) <= units("13") &&
      units(amount) > units("12"),
  );
});
test("observed price impact, movement and age adjust tolerance within hard caps", () => {
  const baseline = calibrated(["XLM", "USDC"], 75, 0, 0, 0);
  assert(calibrated(["XLM", "USDC"], 75, 10, 5, 4) > baseline);
  assert.equal(calibrated(["XLM", "USDC"], 4, 300, 80, 20), 4);
  assert.equal(calibrated(["PYUSD", "USDC"], 75, 300, 80, 20), 10);
});
