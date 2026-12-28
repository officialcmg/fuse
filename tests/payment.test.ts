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
  actualDebits,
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
import {
  maximum,
  route,
  guard,
  now,
  table,
  type Snapshot,
} from "../apps/api/router.ts";
import { portfolio, references, reserveDetails } from "../apps/api/network.ts";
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
        assert(
          cap >= n && cap * 10000n <= actual && (cap + 1n) * 10000n > actual,
        );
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

test("strict bps cannot round up even one atomic unit", async () => {
  assert.equal(ceiling(100n, 1), 100n);
  assert.equal(ceiling(9999n, 1), 9999n);
  assert.equal(ceiling(10000n, 1), 10001n);
  const i = {
    ...intent,
    receiveAmount: fmt(100n),
    maxSlippageBps: 1,
    exclude: ["USDC", "PYUSD", "EURC"] as typeof intent.exclude,
  };
  const p = await plan(snapshot(), i);
  assert.equal(units(p.legs[0].cap), 100n);
  const xdr = build(p).toXDR();
  verify(xdr, p, i);
  p.legs[0].cap = fmt(101n);
  assert.throws(() => verify(xdr, p, i));
});
test("sender room includes buying liabilities and is rechecked before submission", async () => {
  const s = snapshot();
  s.funds.USDC = portfolio(
    {
      subentry_count: 1,
      num_sponsored: 0,
      num_sponsoring: 0,
      balances: [
        {
          asset_type: "credit_alphanum4",
          asset_code: "USDC",
          asset_issuer: asset("USDC").getIssuer(),
          limit: "21",
          balance: "3",
          buying_liabilities: "1",
          selling_liabilities: "0",
          is_authorized: true,
        },
      ],
    },
    5000000n,
  ).USDC;
  assert.equal(s.funds.USDC.room, units("17"));
  const p = await plan(s);
  guard(p, s, rates);
  s.funds.USDC.room--;
  await assert.rejects(plan(s), /temporary receiving/);
  // Even with additional output funds, the frozen legs still need the original room.
  s.funds.USDC.free++;
  assert.throws(() => guard(p, s, rates), /temporary receiving/);
  s.funds.USDC.room = 0n;
  const direct = { ...intent, mode: "direct" as const };
  guard(await plan(s, direct), s, rates);
  for (const i of [intent, direct]) {
    s.recipient.USDC.room = units("20") - 1n;
    await assert.rejects(plan(s, i), /Recipient has insufficient/);
  }
});
test("allocation budgets the exact fee and tries strict receive on thin books", async () => {
  for (const mode of ["direct", "single"] as const) {
    const s = snapshot(),
      ops = mode === "direct" ? 1n : 2n;
    const i = {
      ...intent,
      mode,
      receiveAmount: "1",
      protect: { XLM: "2" },
      maxSlippageBps: 0,
      exclude: ["USDC", "EURC", "PYUSD"] as typeof intent.exclude,
    };
    s.funds.XLM.free = units("3") + ops * s.fee;
    const thin = () =>
      route(
        s,
        i,
        async () => rates,
        async (c, n, k) =>
          k === "receive" && n === units("1")
            ? [{ cost: n, out: n, path: [] }]
            : [],
      );
    assert.equal(((await thin()) as Plan).fee, String(ops * s.fee));
    s.funds.XLM.free--;
    await assert.rejects(thin);
    s.funds.XLM.free = units("2") + ops * s.fee;
    const stable = {
      ...i,
      exclude: ["USDC", "XLM", "PYUSD"] as typeof intent.exclude,
    };
    assert.equal((await plan(s, stable)).fee, String(ops * s.fee));
    s.funds.XLM.free--;
    await assert.rejects(plan(s, stable));
  }
});
test("direct payment can avoid a second fee even with some output asset available", async () => {
  const s = snapshot();
  s.funds.XLM.free = s.fee;
  const p = await plan(s, { ...intent, receiveAmount: "4", mode: "direct" });
  assert.equal(p.fee, String(s.fee));
  assert.deepEqual(
    p.legs.map((l) => l.coin),
    ["EURC"],
  );
});
test("a thin book can fill the last small residual", async () => {
  const s = snapshot();
  const i = { ...intent, receiveAmount: "13.01", maxSlippageBps: 0 };
  const p = (await route(
    s,
    i,
    async () => rates,
    async (c, n, k) =>
      c === "XLM" && (k === "send" || n > units("0.01"))
        ? []
        : [{ cost: n, out: n, path: [] }],
  )) as Plan;
  assert.equal(
    units(p.legs.find((l) => l.coin === "XLM")!.output),
    units("0.01"),
  );
  guard(p, s, rates);
});
test("one fee suffices for capacity using only existing output", async () => {
  const s = snapshot();
  s.funds.XLM.free = s.fee;
  for (const mode of ["single", "direct"] as const) {
    const value = await route(
      s,
      { ...intent, mode, exclude: ["EURC", "PYUSD"] },
      async () => rates,
      async () => [],
      true,
    );
    assert.equal(value, fmt(units("3")));
  }
});

test("a budget-weighted split leaves room for two independent but dearer paths", async () => {
  const s = snapshot();
  s.funds.EURC.free = units("4");
  s.funds.PYUSD.free = units("5");
  const i = input.parse({
    ...intent,
    receiveAsset: "XLM",
    receiveAmount: "11.5",
    exclude: ["XLM"],
    maxSlippageBps: 0,
  });
  const p = await route(
    s,
    i,
    async () => rates,
    async (c, n) => {
      if (c === "USDC") return [{ path: [], cost: n, out: n }];
      return [
        { path: ["USDC"], cost: n, out: n },
        { path: [], cost: n + n / 100n, out: n },
      ];
    },
  );
  assert(typeof p !== "string");
  assert.equal(p.legs.length, 3);
  assert(
    p.legs.every(
      (l) => l.path.length === 0 && units(l.cap) < s.funds[l.coin].free,
    ),
  );
  guard(p, s, rates);
  verify(build(p).toXDR(), p, i);
});

test("funding bounds distinguish restricted balances from a proven shortfall", async () => {
  const s = snapshot();
  const i = { ...intent, receiveAmount: "10", maxSlippageBps: 0 };
  s.funds.USDC.free = 0n;
  s.funds.XLM.free = s.fee * 2n;
  s.funds.PYUSD.free = 0n;
  s.funds.EURC.free = units("9.7");
  await assert.rejects(
    plan(s, {
      ...i,
      mode: "direct",
      exclude: ["XLM", "EURC"],
      receiveAmount: "100",
    }),
    { code: "INSUFFICIENT_FUNDS" },
  );
  const favorable = () =>
    route(
      s,
      { ...i, exclude: ["XLM"] },
      async () => rates,
      async (_, n) => [{ cost: units("9.7"), out: n, path: [] }],
    );
  // A valid rate at the exact 97% boundary can fund more than face value.
  assert.equal(((await favorable()) as Plan).legs[0].output, fmt(units("10")));
  s.funds.EURC.free--;
  s.funds.XLM.free = s.fee;
  await assert.rejects(plan(s, i), { code: "INSUFFICIENT_XLM" });
  await assert.rejects(
    route(
      s,
      { ...i, mode: "direct" },
      async () => rates,
      async () => {
        throw Error("unnecessary market lookup");
      },
    ),
    { code: "INSUFFICIENT_FUNDS" },
  );
  await assert.rejects(
    plan(snapshot(), { ...intent, protect: { EURC: "9" } }),
    { code: "FUNDING_RESTRICTED" },
  );
  await assert.rejects(
    plan(snapshot(), { ...intent, exclude: ["EURC", "PYUSD"] }),
    { code: "FUNDING_RESTRICTED" },
  );
  await assert.rejects(plan(snapshot(), { ...intent, receiveAmount: "45" }), {
    code: "INSUFFICIENT_FUNDS",
  });
});
test("quote rejection codes describe observed routes, including mixed failures", async () => {
  const s = snapshot();
  const i = {
    ...intent,
    receiveAmount: "13",
    exclude: ["XLM", "PYUSD"] as typeof intent.exclude,
  };
  const run = (cost: string) =>
    route(
      s,
      i,
      async () => rates,
      async (_, n) => (cost ? [{ cost: units(cost), out: n, path: [] }] : []),
    );
  await assert.rejects(run(""), { code: "NO_LIQUIDITY_FOUND" });
  await assert.rejects(run("10.31"), { code: "PRICE_LIMIT" });
  await assert.rejects(run("10"), { code: "SPEND_LIMIT" });
  await assert.rejects(
    route(
      s,
      { ...i, exclude: ["PYUSD"] },
      async () => rates,
      async (c, n) => (c === "XLM" ? [] : [{ cost: 2n * n, out: n, path: [] }]),
    ),
    { code: "NO_SAFE_ROUTE", blockers: ["NO_LIQUIDITY_FOUND", "PRICE_LIMIT"] },
  );
  await assert.rejects(
    route(
      s,
      i,
      async () => rates,
      async () => {
        throw Error("upstream timeout");
      },
    ),
    /upstream timeout/,
  );
  s.recipient.USDC.enabled = false;
  await assert.rejects(plan(s), { code: "RECIPIENT_ASSET_DISABLED" });
  s.recipient.USDC.enabled = true;
  s.recipient.USDC.room = 1n;
  await assert.rejects(plan(s), { code: "RECIPIENT_CAPACITY" });
});

test("self conversion delivers only new output and never pays the existing balance to itself", async () => {
  const i = input.parse({
    ...intent,
    destination: source,
    mode: "direct",
    exclude: ["USDC"],
    receiveAmount: "25",
  });
  const p = await plan(snapshot(), i);
  const t = build(p);
  assert.equal(t.operations.length, 3);
  for (const op of t.operations) {
    assert(op.type === "pathPaymentStrictReceive");
    assert.equal(op.destination, source);
    assert(!op.sendAsset.equals(asset("USDC")));
  }
  assert.equal(
    p.legs.reduce((n, l) => n + units(l.output), 0n),
    units("25"),
  );
  verify(t.toXDR(), p, i);
  for (const bad of [
    { ...i, exclude: [] },

    {
      ...i,
      destination: new MuxedAccount(new Account(source, "0"), "1").accountId(),
    },
  ]) {
    assert(!input.safeParse(bad).success);
    assert.throws(() => validate({ ...p, intent: bad }, bad));
  }
  const short = snapshot();
  short.recipient.USDC.room = units("25") - 1n;
  await assert.rejects(plan(short, i), /capacity/);
});

test("Max uses all four eligible balances, funds the exact fee and respects both trustline limits", async () => {
  const s = snapshot();
  const i = { ...intent, exclude: [], maxSlippageBps: 0 };
  const run = () =>
    maximum(
      s,
      i,
      async () => rates,
      async (_, n) => [{ path: [], cost: n, out: n }],
    );
  const p = await run();
  assert.equal(p.intent.receiveAmount, "32.9896000");
  assert.equal(p.legs.length, 4);
  assert.equal(p.fee, "4000");
  verify(build(p).toXDR(), p, p.intent);
  s.recipient.USDC.room = units("9");
  assert.equal((await run()).intent.receiveAmount, "9.0000000");
  s.funds.USDC.room = units("2");
  assert.equal((await run()).intent.receiveAmount, "5.0000000");
});
test("Max respects protected XLM, excluded assets and self conversion", async () => {
  const s = snapshot();
  const i = input.parse({
    ...intent,
    destination: source,
    mode: "direct",
    exclude: ["USDC", "EURC"],
    protect: { XLM: "9" },
    maxSlippageBps: 0,
  });
  const p = await maximum(
    s,
    i,
    async () => rates,
    async (_, n) => [{ path: [], cost: n, out: n }],
  );
  assert.equal(p.intent.receiveAmount, "10.9998000");
  assert.equal(p.fee, "2000");
  assert.deepEqual(
    p.legs.map((l) => l.coin),
    ["XLM", "PYUSD"],
  );
  verify(build(p).toXDR(), p, p.intent);
});
test("Max won't count unverified strict-send outputs or overlapping markets", async () => {
  const s = snapshot();
  const i = { ...intent, exclude: [], maxSlippageBps: 0 };
  const p = await maximum(
    s,
    i,
    async () => rates,
    async (c, n, k) =>
      c === "PYUSD" && k === "receive"
        ? []
        : [{ path: c === "XLM" ? ["EURC"] : [], cost: n, out: n }],
  );
  assert.equal(p.intent.receiveAmount, "13.0000000");
  assert.equal(p.legs.length, 2);
});
test("Max needs no market data for same-asset payments and enforces fee plus protected funds", async () => {
  const s = snapshot();
  const fail = async () => {
    throw Error("market should not be called");
  };
  const i = input.parse({
    ...intent,
    receiveAsset: "XLM",
    exclude: ["USDC", "EURC", "PYUSD"],
    protect: { XLM: "1" },
  });
  const p = await maximum(s, i, fail, fail);
  assert.equal(p.intent.receiveAmount, "8.9999000");
  s.funds.XLM.free = units("1");
  await assert.rejects(maximum(s, i, fail, fail), /fee/);
});

test("Final balance uses checkout swaps without the payment, existing debit or extra fee", async () => {
  const s = snapshot();
  const i = {
    ...intent,
    destination: source,
    receiveAmount: "23",
    exclude: [],
    maxSlippageBps: 0,
  };
  s.funds.USDC.room = s.recipient.USDC.room = units("20");
  const p = await plan(s, i);
  assert.equal(p.startingBalance, "3.0000000");
  assert.equal(p.fee, String(p.legs.length * 1000));
  assert(p.legs.every((l) => l.coin !== "USDC"));
  assert.equal(
    p.legs.reduce((sum, l) => sum + units(l.output), 0n),
    units("20"),
  );
  const t = build(p);
  assert(
    t.operations.every(
      (o) => o.type === "pathPaymentStrictReceive" && o.destination === source,
    ),
  );
  t.sign(key);
  verify(t.toXDR(), p, i, true);
  const ops = p.legs.map((l) => ({
    asset: l.coin,
    debit: l.estimate,
    credit: l.output,
    output: "USDC",
  }));
  assert.equal(actualDebits(p, ops).length, p.legs.length);
  assert.throws(() =>
    actualDebits(p, [
      ...ops,
      { asset: "USDC", output: "USDC", debit: "23", credit: "23" },
    ]),
  );
  assert.throws(() => validate({ ...p, startingBalance: "2" }, i));
  assert.throws(() => validate({ ...p, startingBalance: undefined }, i));
  s.funds.USDC.free++;
  assert.throws(() => guard(p, s, rates), /Starting balance changed/);
  for (const amount of ["3", "2"]) {
    await assert.rejects(plan(s, { ...i, receiveAmount: amount }), {
      code: "TARGET_ALREADY_MET",
    });
  }
});
test("Self Max and capacity count existing output exactly once and limit only new credits", async () => {
  const s = snapshot();
  const i = input.parse({
    ...intent,
    destination: source,
    exclude: [],
    protect: { USDC: "2" },
    maxSlippageBps: 0,
  });
  const lookup = async (_: unknown, n: bigint) => [
    { out: n, cost: n, path: [] },
  ];
  const p = await maximum(s, i, async () => rates, lookup);
  assert.equal(p.intent.receiveAmount, "32.9897000");
  assert.equal(p.legs.length, 3);
  assert.equal(p.fee, "3000");
  verify(build(p).toXDR(), p, p.intent);
  assert.equal(
    await route(s, p.intent, async () => rates, lookup, true),
    p.intent.receiveAmount,
  );
  s.funds.USDC.room = s.recipient.USDC.room = units("2");
  const clipped = await maximum(s, i, async () => rates, lookup);
  assert.equal(clipped.intent.receiveAmount, "5.0000000");
  assert.equal(clipped.legs[0].output, "2.0000000");
  s.funds.USDC.free = 0n;
  const empty = await maximum(s, i, async () => rates, lookup);
  assert.equal(empty.startingBalance, "0.0000000");
  assert.equal(empty.intent.receiveAmount, "2.0000000");
});
test("Self XLM targets count the reserve and subtract the operation fee ceiling", async () => {
  const s = snapshot();
  s.funds.XLM.balance = units("12.5");
  const i = input.parse({
    ...intent,
    destination: source,
    receiveAsset: "XLM",
    receiveAmount: "14",
    exclude: ["EURC", "PYUSD"],
    maxSlippageBps: 0,
  });
  const p = await plan(s, i);
  assert.equal(p.startingBalance, "12.5000000");
  assert.equal(p.legs[0].output, "1.5001000");
  verify(build(p).toXDR(), p, i);
  const m = await maximum(
    s,
    i,
    async () => rates,
    async (_, n) => [{ cost: n, out: n, path: [] }],
  );
  assert.equal(m.intent.receiveAmount, "15.4999000");
  verify(build(m).toXDR(), m, m.intent);
});

test("Max keeps the larger floor, accepts zero and enforces the last stroop at recheck", async () => {
  const s = snapshot();
  const i = input.parse({
    ...intent,
    receiveAsset: "XLM",
    exclude: ["USDC", "EURC", "PYUSD"],
  });
  const fail = async () => {
    throw Error("unexpected market request");
  };
  const run = (buffer?: string, keep = "0") =>
    maximum(s, { ...i, protect: { XLM: keep } }, fail, fail, buffer);
  const p = await run();
  assert.equal(p.intent.receiveAmount, "9.9899000");
  assert.equal(p.intent.protect.XLM, "0.01");
  assert.equal(i.protect.XLM, undefined);
  guard(p, s);
  assert.equal((await run("0")).intent.receiveAmount, "9.9999000");
  assert.equal((await run("0", "0.5")).intent.receiveAmount, "9.4999000");
  assert.equal((await run("0.01", "0.5")).intent.receiveAmount, "9.4999000");
  assert.equal((await run("0.5", "0.01")).intent.receiveAmount, "9.4999000");
  s.funds.XLM.free--;
  assert.throws(() => guard(p, s), { code: "BALANCE_CHANGED" });
  s.funds.XLM.free = units("0.0101001");
  assert.equal((await run()).intent.receiveAmount, "0.0000001");
  s.funds.XLM.free -= 2n;
  await assert.rejects(run(), { code: "INSUFFICIENT_XLM" });
  assert.equal((await run("0")).intent.receiveAmount, "0.0099999");
});

test("reserve breakdown includes empty lines, other entries and sponsorship, excluding offers from the minimum", () => {
  const account = {
    subentry_count: 6,
    num_sponsoring: 1,
    num_sponsored: 2,
    balances: [
      {
        asset_type: "native",
        balance: "8",
        selling_liabilities: "1.25",
        buying_liabilities: "0",
      },
      ...(["USDC", "EURC", "PYUSD"] as const).map((coin) => ({
        asset_code: coin,
        asset_issuer: asset(coin).getIssuer(),
        balance: "0",
        limit: "10",
        buying_liabilities: "0",
        selling_liabilities: "0",
      })),
    ],
  };
  const base = units("0.5");
  const r = reserveDetails(account, base);
  assert.deepEqual(r.trustlines.sort(), ["EURC", "PYUSD", "USDC"]);
  assert.equal(r.other, "1.5000000");
  assert.equal(r.total, "3.5000000");
  assert.equal(
    units(r.total),
    units(r.account) +
      BigInt(r.trustlines.length) * base +
      units(r.other) +
      units(r.sponsoring) -
      units(r.sponsored),
  );
  assert.equal(portfolio(account, base).XLM.free, units("3.25"));
  assert.equal(r.sellingLiabilities, "1.2500000");
});
