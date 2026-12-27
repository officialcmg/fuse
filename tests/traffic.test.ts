import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Lane,
  Overloaded,
  quoting,
  shared,
  Busy,
} from "../apps/api/traffic.ts";
import { query, horizon } from "../apps/api/network.ts";
import { Networks } from "@stellar/stellar-sdk";

test("bounded queue expires and releases capacity even on failures", async () => {
  const lane = new Lane(1, 1, 10);
  let release!: () => void;
  const first = lane.run(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const second = lane.run(async () => assert.fail("expired work ran"));
  await assert.rejects(
    lane.run(async () => 1),
    Overloaded,
  );
  await assert.rejects(second, Overloaded);
  release();
  await first;
  await assert.rejects(
    lane.run(async () => {
      throw Error();
    }),
  );
  assert.equal(await lane.run(async () => 1), 1);
});
test("only discovery shares pending reads, only public data persists, failed loads retry", async () => {
  let n = 0;
  const read = async () => ++n;
  await quoting.run(true, async () => {
    assert.deepEqual(
      await Promise.all([shared("wallet", read), shared("wallet", read)]),
      [1, 1],
    );
    assert.equal(await shared("wallet", read), 2);
    await assert.rejects(
      shared(
        "pool:1",
        async () => {
          throw Error();
        },
        true,
      ),
    );
    assert.equal(await shared("pool:1", read, true), 3);
    assert.equal(await shared("pool:1", read, true), 3);
    assert.equal(await shared("pool:2", read, true), 4);
  });
  assert.equal(await shared("pool:2", read, true), 5);
});
test("provider cooldown permits validated discovery fallback but never substitutes expiry evidence", async (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.startsWith(horizon + "/")) {
      requests++;
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "60" },
      });
    }
    assert.equal(new URL(url).hostname, "horizon.stellar.lobstr.co");
    if (url.endsWith("/"))
      return Response.json({ network_passphrase: Networks.PUBLIC });
    if (url.includes("/ledgers"))
      return Response.json({
        _embedded: {
          records: [
            {
              sequence: 1,
              closed_at: new Date().toISOString(),
              base_fee_in_stroops: 100,
              base_reserve_in_stroops: 5000000,
            },
          ],
        },
      });
    return Response.json({ account_id: "a" });
  });
  await quoting.run(true, async () => {
    assert.equal((await query("/accounts/a")).account_id, "a");
    assert.equal((await query("/accounts/a")).account_id, "a");
  });
  await assert.rejects(
    query("/transactions/abc", true),
    (e: unknown) => e instanceof Busy && e.retry > 55,
  );
  assert.equal(requests, 1);
});
