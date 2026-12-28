// This process only runs against a disposable standalone Core.
import assert from "node:assert/strict";
import {
  Keypair,
  LiquidityPoolAsset,
  hash,
  Horizon,
  Operation as O,
  TransactionBuilder,
  Transaction,
} from "@stellar/stellar-sdk";
import {
  hex,
  fmt,
  units,
  issuers,
  asset,
  input,
  build,
  verify,
  setup,
  verifySetup,
} from "@fuse/core";
import { portfolio, poolQuote } from "../apps/api/network.ts";
import { route, now, table } from "../apps/api/router.ts";
const url = "http://127.0.0.1:18573";
const net = (await (await fetch(url)).json()).network_passphrase;
assert.equal(net, "Standalone Network ; February 2017");
const server = new Horizon.Server(url, { allowHttp: true });
const root = Keypair.fromRawEd25519Seed(hash(Buffer.from(net)));

// Horizon can answer ledger queries before account ingestion is ready.
for (let attempt = 0; ; attempt++) {
  try {
    // Quickstart changes the root sequence during its upgrades and Friendbot setup.
    const state = await (await fetch(url)).json();
    if (!(
      state.history_latest_ledger >= 25 &&
      state.core_latest_ledger - state.history_latest_ledger <= 2
    ))
      throw Error("Waiting for ledger synchronization");
    await server.loadAccount(root.publicKey());
    break;
  } catch (error) {
    if (attempt >= 45) throw error;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
const [a, b, p, r, h] = Array.from({ length: 5 }, () => Keypair.random());
issuers.USDC = a.publicKey();
issuers.EURC = b.publicKey();
const usd = asset("USDC"),
  eur = asset("EURC");
const load = (k: Keypair) => server.loadAccount(k.publicKey());
async function submit(t: Transaction) {
  const hash = hex(t.hash());
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await server.submitTransaction(t);
      return;
    } catch (e: any) {
      const status = e.response?.status;
      if (status === 400 && e.response.data.extras?.result_codes)
        throw {
          response: {
            data: {
              extras: { result_codes: e.response.data.extras.result_codes },
            },
          },
        };
      if (
        ![502, 503, 504].includes(status) &&
        !["ETIMEDOUT", "ECONNRESET"].includes(e.code)
      )
        throw Error("Unexpected Horizon response " + status);
      for (let n = 0; n < 6; n++) {
        const res = await fetch(url + "/transactions/" + hash);
        if (res.ok) {
          const record = await res.json();
          assert.equal(record.hash, hash);
          assert(record.successful);
          return;
        }
        if (res.status !== 404)
          throw Error("Cannot establish transaction state");
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      if (now() >= Number(t.timeBounds?.maxTime) - 3) break;
    }
  }
  throw Error("Standalone transaction unresolved " + hash);
}
async function send(t: Transaction, ...keys: Keypair[]) {
  t.sign(...keys);
  await submit(t);
}
async function tx(
  k: Keypair,
  ops: ReturnType<typeof O.payment>[],
  ...keys: Keypair[]
) {
  const builder = new TransactionBuilder(await load(k), {
    networkPassphrase: net,
    fee: "100",
  });
  ops.forEach((op) => builder.addOperation(op));
  await send(builder.setTimeout(150).build(), k, ...keys);
}
await tx(
  root,
  [a, b, p, r, h].map((k) =>
    O.createAccount({ destination: k.publicKey(), startingBalance: "100" }),
  ),
);
await tx(
  a,
  [
    O.changeTrust({ asset: eur }),
    O.changeTrust({ asset: eur, source: p.publicKey() }),
    O.payment({
      asset: eur,
      source: b.publicKey(),
      destination: p.publicKey(),
      amount: "12.1",
    }),
    ...[eur, asset("XLM")].map((buying) =>
      O.manageSellOffer({ selling: usd, buying, amount: "1000", price: "1" }),
    ),
  ],
  p,
  b,
);
for (const owner of [p, r]) {
  const details = {
    owner: owner.publicKey(),
    payer: p.publicKey(),
    coin: "USDC" as const,
    expires: now() + 70,
    sequence: (await load(p)).sequence,
    feePerOp: "100",
  };
  const t = setup(details, net);
  t.sign(p);
  if (p !== owner) {
    assert.throws(() =>
      verifySetup(t.toXDR(), details, [details.payer, details.owner], net),
    );
    t.sign(owner);
  }
  await submit(
    verifySetup(
      t.toXDR(),
      details,
      [...new Set([details.owner, details.payer])],
      net,
    ),
  );
}
assert.equal((await load(r)).num_sponsored, 1);
const funds = async (k: Keypair) => portfolio(await load(k), 5000000n);
for (const kind of ["rollback", "single", "direct"]) {
  const i = input.parse({
    source: p.publicKey(),
    destination: r.publicKey(),
    receiveAmount: "20",
    receiveAsset: "USDC",
    mode: kind === "direct" ? "direct" : "single",
    protect: kind === "direct" ? {} : { XLM: "89" },
  });
  const plan = await route(
    {
      funds: await funds(p),
      recipient: await funds(r),
      fee: 100n,
      sequence: (await load(p)).sequence,
      ledger: 1,
      required: false,
      at: now(),
    },
    i,
    async () => table(() => 10000000n),
    async (_, n) => [{ out: n, cost: n, path: [] }],
  );
  assert(typeof plan !== "string");
  if (kind !== "direct") assert.equal(plan.legs.length, 2);
  if (kind === "rollback") plan.intent.destination = h.publicKey();
  const t = build(plan, net);
  t.sign(p);
  verify(t.toXDR(), plan, i, true, net);
  if (kind === "rollback") {
    await assert.rejects(submit(t), (e: any) =>
      e.response.data.extras.result_codes.operations.includes("op_no_trust"),
    );
    assert.equal((await funds(p)).EURC.free, 121000000n);
  } else await submit(t);
  assert.equal(
    (await funds(r)).USDC.free,
    kind === "rollback" ? 0n : kind === "single" ? 200000000n : 400000000n,
  );
  assert((await funds(p)).USDC.enabled);
  console.log(kind, "passed");
}

// Only this local pool trades XLM for EURC. Its exact integer input must suffice.
const native = asset("XLM");
const poolAsset = new LiquidityPoolAsset(native, eur, 30);
const poolId = poolAsset.toString().split(":")[1];
await tx(
  h,
  [
    O.changeTrust({ asset: eur }),
    O.payment({
      asset: eur,
      amount: "20",
      source: b.publicKey(),
      destination: h.publicKey(),
    }),
    O.changeTrust({ asset: poolAsset }),
    O.liquidityPoolDeposit({
      liquidityPoolId: poolId,
      maxAmountA: "20",
      maxAmountB: "20",
      minPrice: "1",
      maxPrice: "1",
    }),
  ],
  b,
);
const reserves = { input: units("20"), output: units("20") };
const swap = poolQuote(reserves, units("0.01"), "receive");
assert(swap);
const start = await funds(p);
await tx(p, [
  O.pathPaymentStrictReceive({
    sendAsset: native,
    sendMax: fmt(swap.cost),
    destination: p.publicKey(),
    destAsset: eur,
    destAmount: fmt(swap.out),
    path: [],
  }),
]);
const end = await funds(p);
assert.equal(end.EURC.free - start.EURC.free, swap.out);
assert.equal(start.XLM.free - end.XLM.free, swap.cost + 100n);
console.log("Exact direct pool debit passed");

// Start with a real output balance and settle only the gap back to the sender.
await tx(a,[O.payment({asset:usd,destination:p.publicKey(),amount:"3"})])
const selfFunds=await funds(p)
const selfIntent=input.parse({source:p.publicKey(),destination:p.publicKey(),receiveAsset:"USDC",receiveAmount:"5",exclude:["EURC"]})
const selfPlan=await route({funds:selfFunds,recipient:selfFunds,fee:100n,sequence:(await load(p)).sequence,ledger:1,required:false,at:now()},selfIntent,async()=>table(()=>10000000n),async(_,n)=>[{out:n,cost:n,path:[]}])
assert(typeof selfPlan!=="string")
const selfTx=build(selfPlan,net)
assert.deepEqual(selfTx.operations.map(op=>op.type),["pathPaymentStrictReceive"])
selfTx.sign(p)
await submit(verify(selfTx.toXDR(),selfPlan,selfIntent,true,net))
const afterSelf=await funds(p)
assert.equal(afterSelf.USDC.free,units("5"))
assert.equal(selfFunds.XLM.free-afterSelf.XLM.free,units("2")+100n)
console.log("Self target retained 3 USDC and converted exactly 2 USDC")
