import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { Keypair, LiquidityPoolAsset } from "@stellar/stellar-sdk";
import { asset, build, input, issuers, max, units, verify } from "@fuse/core";
import { paths, poolQuote } from "../apps/api/network.ts";
import { now, route, table } from "../apps/api/router.ts";

test("constant product receive uses the least sufficient input, including fee", () => {
  fc.assert(
    fc.property(
      fc.bigInt({ min: 1n, max: 10n ** 12n }),
      fc.bigInt({ min: 2n, max: 10n ** 14n }),
      fc.bigInt({ min: 0n, max: 10n ** 12n }),
      (input, output, k) => {
        const n = 1n + (k % (output - 1n)),
          pool = { input, output };
        const q = poolQuote(pool, n, "receive");
        if (!q) {
          assert(input * n * 10000n > (max - input) * (output - n) * 9970n);
          return;
        }
        assert(poolQuote(pool, q.cost, "send")!.out >= n);
        assert((poolQuote(pool, q.cost - 1n, "send")?.out ?? 0n) < n);
      },
    ),
  );
  const pool = { input: 100n, output: 100n };
  assert.equal(poolQuote(pool, 100n, "receive"), null);
  assert.equal(poolQuote({ ...pool, input: max - 1n }, 2n, "send"), null);
  assert.equal(poolQuote({ ...pool, output: 0n }, 1n, "receive"), null);
});

test("independent direct pool resolves a shared market only with fresh, pinned reserves", async (t) => {
  const source = Keypair.random().publicKey(),
    destination = Keypair.random().publicKey();
  const intent = input.parse({
    source,
    destination,
    receiveAmount: "1",
    receiveAsset: "XLM",
    exclude: ["XLM", "PYUSD"],
    maxSlippageBps: 30,
  });
  const funds = table(() => ({
    free: units("0.54"),
    enabled: true,
    room: units("50"),
  }));
  const snapshot = {
    funds,
    recipient: funds,
    required: false,
    at: now(),
    ledger: 9,
    sequence: "10",
    fee: 1000n,
  };
  const rates = table(() => units("1"));
  const poolId = new LiquidityPoolAsset(asset("XLM"), asset("EURC"), 30)
    .toString()
    .split(":")[1];
  let mode = "missing",
    reads = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const u = new URL(url);
    if (u.pathname.startsWith("/liquidity_pools/")) {
      reads++;
      assert.equal(u.pathname, "/liquidity_pools/" + poolId);
      if (mode === "missing") return new Response(null, { status: 404 });
      return Response.json(
        {
          id: poolId,
          type: "constant_product",
          fee_bp: 30,
          reserves: [
            { asset: "native", amount: "1000" },
            {
              asset:
                mode === "issuer" ? "EURC:other" : asset("EURC").toString(),
              amount: "1000",
            },
          ],
        },
        { headers: { "latest-ledger": mode === "stale" ? "8" : "9" } },
      );
    }
    const send = u.pathname.endsWith("strict-send");
    const c = (
      send
        ? u.searchParams.get("source_asset_code")
        : u.searchParams.get("source_assets")?.split(":")[0]
    ) as "USDC" | "EURC";
    const n = u.searchParams.get(send ? "source_amount" : "destination_amount");
    const middle = {
      asset_type: "credit_alphanum4",
      asset_code: "USDC",
      asset_issuer: issuers.USDC,
    };
    return Response.json({
      _embedded: {
        records: [
          {
            source_asset_type: "credit_alphanum4",
            source_asset_code: c,
            source_asset_issuer: issuers[c],
            destination_asset_type: "native",
            source_amount: n,
            destination_amount: n,
            path: c === "EURC" ? [middle] : [],
          },
        ],
      },
    });
  });
  const run = () => route(snapshot, intent, async () => rates, paths("XLM", 9));
  mode = "missing";
  await assert.rejects(run(), {
    code: "NO_SAFE_ROUTE",
    blockers: ["SPEND_LIMIT", "MARKET_OVERLAP"],
  });
  for (mode of ["issuer", "stale"])
    await assert.rejects(run(), /Market data incomplete/);
  mode = "ready";
  reads = 0;
  const p = await run();
  assert(typeof p !== "string");
  assert.equal(reads, 1);
  assert.equal(p.legs.length, 2);
  assert(
    p.legs.every((l) => !l.path.length && units(l.cap) <= funds[l.coin].free),
  );
  verify(build(p).toXDR(), p, intent);
  const fresh = paths("XLM", 9);
  const leg = p.legs.find((l) => l.coin === "EURC")!;
  assert(
    (await fresh("EURC", units(leg.output), "receive")).some(
      (q) => !q.path.length && q.cost === units(leg.estimate),
    ),
  );
  assert.equal(reads, 2);
  const reverse = await paths("EURC", 9)("XLM", units("1"), "receive");
  assert(
    reverse.some(
      (q) =>
        !q.path.length &&
        q.cost ===
          poolQuote(
            { input: units("1000"), output: units("1000") },
            units("1"),
            "receive",
          )!.cost,
    ),
  );
});
