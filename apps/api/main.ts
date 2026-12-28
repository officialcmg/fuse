import Fastify from "fastify";
import cors from "@fastify/cors";
import {
  discover,
  relay,
  redis,
  limit,
  available,
  throttle,
} from "./traffic.ts";
import type { FastifyRequest } from "fastify";
import postgres from "postgres";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  actualDebits,
  scale,
  verifySetup,
  PaymentError,
  canonical,
  units,
  build,
  check,
  coins,
  fmt,
  hex,
  input,
  issuers,
  setup,
  setupInput,
  verify,
  wallet,
  type Intent,
  type Plan,
} from "@fuse/core";
import { guard, now, route, maximum, table } from "./router.ts";
import {
  absentAfter,
  account,
  horizon,
  ledger,
  noOffers,
  paths,
  portfolio,
  reserveDetails,
  prices,
  query,
  snapshot,
} from "./network.ts";
import { preview } from "./demo.ts";
import { openapi, setupVerification, maxInput } from "./schema.ts";

const sql = postgres(process.env.DATABASE_URL!, {
  max: 6,
  connect_timeout: 6,
  onnotice: () => {},
});
await sql`create table if not exists payments(
 id uuid primary key, hash text unique not null, source text not null,
 plan jsonb not null, expires bigint not null, status text not null default 'quoted',receipt jsonb)`;
await sql`create unique index if not exists in_flight on payments(source) where status in ('pending','unknown')`;
await sql`create index if not exists cleanup on payments(expires)`;
await sql`alter table payments add column if not exists envelope_digest text,add column if not exists attempts int not null default 0,add column if not exists attempted_at bigint,add column if not exists next_check bigint not null default 0,add column if not exists deferrals integer not null default 0`;
await sql`create table if not exists developers (key_digest text primary key,enabled boolean not null default true, requests bigint not null default 0)`;
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const app = Fastify({
  bodyLimit: 16384,
  trustProxy: (_address, hop) => hop === 0,
  logger: false,
});
await app.register(cors, {
  origin: "*",
  allowedHeaders: ["Content-Type", "X-API-Key"],
});
const clients = new WeakMap<FastifyRequest, string>();
app.addHook("onRequest", async (req, res) => {
  const key = req.headers["x-api-key"];
  if (req.routeOptions.url === "/health/ready") return;
  if (key === undefined) return limit("ip:" + req.ip, 240);
  await limit("auth:" + req.ip, 1200);
  const accepted =
    typeof key === "string" &&
    key.length <= 256 &&
    (await sql`update developers set requests=requests+1 where key_digest=${digest(key)} and enabled returning enabled`);
  if (!accepted || !accepted.length)
    return res
      .status(401)
      .send({ code: "INVALID_API_KEY", error: "Invalid developer key." });
  const client = "dev:" + digest(String(key));
  clients.set(req, client);
  await limit(client, 600);
});
app.addHook("onResponse", async (req, res) => {
  if (req.routeOptions.url === "/health/ready") return;
  console.info(
    JSON.stringify({
      route: req.routeOptions.url,
      status: res.statusCode,
      ms: Math.round(res.elapsedTime),
    }),
  );
});
app.addHook("onSend", async (req, res, payload) => {
  res.header("Cache-Control", "no-store");
  return payload;
});
app.setErrorHandler((e: any, req, res) => {
  if (e instanceof PaymentError) {
    return res.status(422).send({
      code: e.code,
      error: e.message,
      ...(e.blockers?.length ? { blockers: e.blockers } : {}),
    });
  }
  if (e.code === "23505")
    return res.status(409).send({
      code: "CONFLICT",
      error: "Another payment is pending. Check its hash.",
    });
  if (e instanceof z.ZodError || e.statusCode === 400)
    return res.status(400).send({
      code: "INVALID_REQUEST",
      error: "Invalid request. Check amounts, memo and addresses.",
    });
  res.header("Retry-After", String(e.retry ?? 2));
  if (e.statusCode === 429)
    return res
      .status(429)
      .send({ code: "RATE_LIMITED", error: "Slow down and retry shortly." });
  console.error("Request unavailable", req.routeOptions.url, e.name);
  return res.status(503).send({
    code: "SERVICE_UNAVAILABLE",
    error: "Service unavailable. Check status before retrying.",
  });
});
app.get("/health/ready", async () => {
  await sql`select 1`;
  return { ready: true };
});
app.get("/openapi.json", async () => openapi);
app.get("/v1/assets", async () => ({ network: "public", issuers }));
app.get("/v1/prices", async () => {
  const rates = await prices();
  return { usd: table((coin) => fmt(rates[coin])) };
});
app.get("/v1/balances/:source", async (req) => {
  const { source } = z.object({ source: wallet }).parse(req.params);
  const [a, l] = await Promise.all([account(source, true), ledger()]);
  const b = portfolio(a, l.reserve);
  return {
    ledger: l.ledger,
    baseReserve: fmt(l.reserve),
    reserve: reserveDetails(a, l.reserve),
    balances: coins.map((coin) => ({
      coin,
      enabled: b[coin].enabled,
      balance: fmt(b[coin].balance ?? b[coin].free),
      available: fmt(b[coin].free),
      room: fmt(b[coin].room),
    })),
  };
});
async function prepareSetup(i: z.infer<typeof setupInput>) {
  const sponsored = i.owner !== i.payer;
  const [a, d, l] = await Promise.all([
    account(i.payer, true),
    account(i.owner, true),
    ledger(),
  ]);
  check(
    !d.balances.some(
      (v: any) => v.asset_code === i.coin && v.asset_issuer === issuers[i.coin],
    ),
    "Trustline already exists.",
  );
  check(
    portfolio(a, l.reserve).XLM.free >=
      l.reserve + l.fee * (sponsored ? 3n : 1n),
    "Insufficient reserve.",
  );
  const details = {
    ...i,
    expires: now() + 75,
    sequence: a.sequence,
    feePerOp: String(l.fee),
  };
  return {
    details,
    xdr: setup(details).toXDR(),
    reserve: fmt(l.reserve),
    signers: [...new Set([i.payer, i.owner])],
  };
}
app.post("/v1/setup", async (req) => prepareSetup(setupInput.parse(req.body)));
app.post("/v1/setup/verify", async (req) => {
  const { intent, details, xdr, reserve } = setupVerification.parse(req.body);
  const current = await prepareSetup(intent);
  check(
    current.reserve === reserve &&
      current.details.sequence === details.sequence &&
      current.details.feePerOp === details.feePerOp,
    "Setup changed. Request a new setup.",
  );
  const tx = verifySetup(xdr, { ...details, ...intent }, current.signers);
  return { hash: hex(tx.hash()), signers: current.signers, reserve };
});
async function market(i: Intent) {
  const [r] = await Promise.all([prices(), noOffers(i.source)]);
  return r;
}
function parseQuote(req: FastifyRequest) {
  if (req.routeOptions.url === "/v1/quotes/max") {
    const { xlmBuffer, ...fields } = maxInput.parse(req.body);
    return {
      intent: input.parse({ ...fields, receiveAmount: "0.0000001" }),
      xlmBuffer,
    };
  }
  return { intent: input.parse(req.body), xlmBuffer: undefined };
}
async function quote(req: FastifyRequest) {
  const { intent: i, xlmBuffer } = parseQuote(req),
    s = await snapshot(i);
  const lookup = paths(i.receiveAsset, s.ledger);
  return xlmBuffer === undefined
    ? route(s, i, () => market(i), lookup)
    : maximum(s, i, () => market(i), lookup, xlmBuffer);
}
const costly = {
  preHandler: async (req: FastifyRequest) => {
    const dev = clients.get(req);
    const owner = dev ?? "ip:" + req.ip;
    await limit("wallet:" + owner + ":" + parseQuote(req).intent.source, 12);
    await limit("discovery:" + owner, dev ? 120 : 60);
  },
};
app.post("/v1/demo", async (req) => {
  await limit("demo:" + req.ip, 24);
  return discover(() => preview(req.body));
});
app.post("/v1/capacity", costly, async (req) =>
  discover(async () => {
    const i = input.parse(req.body),
      s = await snapshot(i);
    const r = await market(i);
    const value =
      coins.reduce(
        (sum, c) => sum + (s.funds[c].enabled ? s.funds[c].free * r[c] : 0n),
        0n,
      ) / scale;
    return {
      indicative: await route(
        s,
        i,
        async () => r,
        paths(i.receiveAsset, s.ledger),
        true,
      ),
      portfolioUSD:
        String(value / scale) + "." + String(value % scale).padStart(7, "0"),
    };
  }),
);
for (const path of ["/v1/quotes", "/v1/quotes/max"])
  app.post(path, costly, async (req) => {
    const p = (await discover(() => quote(req))) as Plan;
    const hash = hex(build(p).hash());
    const outstanding =
      await sql`select id from payments where source=${p.intent.source} and status in ('pending','unknown')`;
    check(
      !outstanding.length,
      "A payment is still pending on this account.",
      "PAYMENT_PENDING",
    );
    const [row] =
      await sql`insert into payments(id,source,expires,plan,hash) values
 (${randomUUID()},${p.intent.source},${p.expires},${sql.json(p)},${hash}) on conflict(hash) do update set hash=excluded.hash returning id,plan,status`;
    check(
      row.status === "quoted" || row.status === "built",
      "Payment already submitted.",
    );
    check(
      canonical(row.plan.intent) === canonical(p.intent),
      "Quote collision. Retry shortly.",
    );
    return { id: row.id, hash, plan: row.plan };
  });
const id = z.strictObject({ id: z.uuid() });
const envelope = id.extend({ xdr: z.string().max(12000) });
async function find(key: string) {
  const [row] = await sql`select * from payments where id=${key}`;
  check(row, "Quote not found.", "QUOTE_NOT_FOUND");
  return row;
}
async function fresh(p: Plan) {
  const [s, r] = await Promise.all([
    snapshot(p.intent),
    p.legs.some((l) => l.coin !== p.intent.receiveAsset)
      ? market(p.intent)
      : undefined,
  ]);
  check(s.ledger >= p.ledger, "Stale ledger.", "STALE_LEDGER");
  guard(p, s, r);
  await Promise.all(
    p.legs
      .filter((l) => l.coin !== p.intent.receiveAsset)
      .map(async (l) => {
        const routes = await paths(p.intent.receiveAsset, s.ledger)(
          l.coin,
          units(l.output),
          "receive",
        );
        check(
          routes.some(
            (q) =>
              q.cost <= units(l.cap) &&
              q.out === units(l.output) &&
              q.path.join() === l.path.join(),
          ),
          "Route changed. Request a new quote.",
          "ROUTE_CHANGED",
        );
      }),
  );
  check(
    p.expires > now() + 3,
    "Quote expired. Request a new quote.",
    "QUOTE_EXPIRED",
  );
}
app.post("/v1/build", async (req) => {
  const row = await find(id.parse(req.body).id);
  await fresh(row.plan);
  const tx = build(row.plan);
  check(hex(tx.hash()) === row.hash, "Hash mismatch.");
  const rows =
    await sql`update payments set status='built' where id=${row.id} and status in ('quoted','built') returning id`;
  check(rows.length, "Check existing payment status.");
  return { xdr: tx.toXDR(), hash: row.hash };
});
app.post("/v1/verify", async (req) => {
  const b = envelope.extend({ signed: z.boolean() }).parse(req.body),
    row = await find(b.id);
  return {
    hash: hex(verify(b.xdr, row.plan, row.plan.intent, b.signed).hash()),
  };
});
const view = (row: any) => ({
  hash: row.hash,
  status: row.status,
  expires: Number(row.expires),
  receipt: row.receipt,
});
// The worker and status poller can run before the relay POST returns.
const relayTimeoutMs = 12000;
const pendingGraceSeconds = relayTimeoutMs / 1000 + 3;
async function enrich(row: any) {
  if (row.status !== "confirmed" || !row.receipt?.error) return view(row);
  const receipt = { ...row.receipt };
  const path = "/transactions/" + row.hash;
  try {
    const ops = (await query(path + "/operations?limit=100"))._embedded.records;
    check(ops.length === receipt.expectedOperations, "Receipt pending.");
    receipt.operations = ops.map((o: any) => ({
      id: o.id,
      asset:
        o.source_asset_code ??
        (o.type === "payment" ? o.asset_code : undefined) ??
        "XLM",
      debit: o.source_amount ?? o.amount,
      destination: o.to_muxed ?? o.to,
      credit: o.amount,
      output: o.asset_code ?? "XLM",
    }));
    receipt.debits = actualDebits(row.plan, receipt.operations);
  } catch {
    console.warn("Confirmed payment receipt deferred");
    return view(row);
  }
  delete receipt.error;
  delete receipt.expectedOperations;
  const [updated] = await sql`update payments set receipt=${sql.json(receipt)}
      where id=${row.id} and status='confirmed' and receipt ? 'error' returning *`;
  return view(updated ?? (await find(row.id)));
}
async function reconcile(row: any) {
  if (["failed", "confirmed", "expired"].includes(row.status))
    return enrich(row);
  const path = "/transactions/" + row.hash;
  const overdue = now() > Number(row.expires) + 20;
  const l = overdue ? await ledger().catch(() => null) : null;
  const tx = await query(path, true);
  let status = row.status,
    receipt: any = null;
  if (tx) {
    check(
      tx.hash === row.hash &&
        typeof tx.successful === "boolean" &&
        Number.isInteger(tx.ledger),
      "Transaction mismatch.",
    );
    status = tx.successful ? "confirmed" : "failed";
    receipt = {
      ledger: tx.ledger,
      fee: tx.fee_charged,
      closed: tx.created_at,
      operations: [],
    };
    if (tx.successful) {
      receipt.expectedOperations = tx.operation_count;
      receipt.error = "Receipt details unavailable. Check again shortly.";
    }
  } else if (
    l &&
    l.at > Number(row.expires) + 5 &&
    (await absentAfter(row.hash, Number(row.expires)))
  )
    status = "expired";
  else {
    // An early 404 is normal. Never let a stale miss overwrite a retry.
    if (
      status !== "pending" ||
      now() < Number(row.attempted_at) + pendingGraceSeconds
    )
      return view(await find(row.id));
    const [uncertain] = await sql`update payments set status='unknown'
      where id=${row.id} and status='pending' and attempts=${row.attempts} returning *`;
    if (uncertain) console.warn("Relay unresolved after confirmation window");
    return view(uncertain ?? (await find(row.id)));
  }
  // A verified receipt for this immutable hash supersedes any in-flight status.
  const [updated] =
    await sql`update payments set status=${status},receipt=${receipt ? sql.json(receipt) : null} where id=${row.id} and status not in ('confirmed','failed','expired') returning *`;
  return enrich(updated ?? (await find(row.id)));
}
app.post("/v1/submit", async (req) => {
  const b = envelope
      .extend({ retry: z.boolean().default(false) })
      .parse(req.body),
    row = await find(b.id);
  if (["confirmed", "failed", "expired"].includes(row.status)) return view(row);
  if (row.status === "pending" || (row.status === "unknown" && !b.retry))
    return view(row);
  check(process.env.RELAY_DISABLED !== "true", "Payment relay is paused.");
  check(
    row.status === "built" || row.status === "unknown",
    "Build this quote first.",
  );
  const tx = verify(b.xdr, row.plan, row.plan.intent, true);
  check(hex(tx.hash()) === row.hash, "Hash mismatch.");
  const fingerprint = digest(b.xdr);
  if (row.status === "unknown") {
    check(
      row.envelope_digest === fingerprint,
      "Retry requires the identical signed envelope.",
    );
    const state = await reconcile(row);
    if (
      state.status !== "unknown" ||
      row.attempts >= 3 ||
      now() < Number(row.attempted_at) + 10
    )
      return state;
  }
  const submitted = await relay.run(async () => {
    available(horizon);
    await fresh(row.plan);
    available(horizon);
    const [pending] =
      await sql`update payments set status='pending',next_check=${now() + pendingGraceSeconds},deferrals=0,envelope_digest=${fingerprint},attempts=attempts+1,attempted_at=${now()} where id=${row.id} and status=${row.status} and attempts=${row.attempts} and expires>${now() + 3} returning *`;
    if (!pending) return null;
    try {
      const response = await fetch(horizon + "/transactions", {
        method: "POST",
        redirect: "error",
        body: new URLSearchParams({ tx: b.xdr }),
        signal: AbortSignal.timeout(relayTimeoutMs),
      });
      throttle(horizon, response);
      if (!response.ok) console.warn("Relay HTTP status", response.status);
      await response.body?.cancel();
    } catch {
      console.warn("Relay response unavailable");
    }
    return pending;
  });
  // Receipt reads use the separate validation budget. Release admission
  // even if the provider is slow to return transaction operations.
  if (!submitted) return view(await find(row.id));
  try {
    return await reconcile(submitted);
  } catch {
    console.warn("Relay receipt deferred");
    return view(await find(row.id));
  }
});
app.get("/v1/status/:hash", async (req, res) => {
  const { hash } = z
    .object({ hash: z.string().regex(/^[0-9a-f]{64}$/) })
    .parse(req.params);
  const [row] = await sql`select * from payments where hash=${hash}`;
  if (!row)
    return res.code(404).send({
      code: "STATUS_NOT_FOUND",
      error: "Transaction record unavailable. Check Stellar by hash.",
    });
  return reconcile(row);
});
await sql`create index if not exists payments_due on payments(next_check,expires,id) where status in ('pending','unknown') or (status='confirmed' and receipt ? 'error')`;
let running = false,
  cleanupAt = 0;
export async function reconcileBatch() {
  if (running) return;
  running = true;
  try {
    // Lease rows briefly in a single transaction. Never hold locks during network I/O.
    const rows = await sql.begin(async (lock) => {
      const [job] =
        await lock`select pg_try_advisory_xact_lock(78090311) as acquired`;
      if (!job.acquired) return [];
      if (now() >= cleanupAt) {
        cleanupAt = now() + 60;
        await lock`delete from payments where expires<${now() - 86400} and status not in ('pending','unknown')`;
      }
      return await lock`with due as (
        select id from payments where next_check<=${now()} and
        (status in ('pending','unknown') or (status='confirmed' and receipt ? 'error'))
        order by next_check,expires,id limit 15 for update skip locked
      ) update payments p set next_check=${now() + 120} from due where p.id=due.id returning p.*`;
    });
    const queue = rows as postgres.Row[];
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          let deferred = true;
          try {
            const result = await reconcile(row);
            deferred = !!result.receipt?.error;
          } catch {
            console.warn("Reconciliation deferred");
          }
          const failures = deferred ? Math.min(4, row.deferrals + 1) : 0;
          await sql`update payments set next_check=${now() + Math.min(120, 15 * 2 ** failures)},deferrals=${failures}
          where id=${row.id} and next_check=${row.next_check}`;
        }
      }),
    );
  } finally {
    running = false;
  }
}
const worker = setInterval(
  () =>
    reconcileBatch().catch(() => console.error("Reconciliation unavailable")),
  5000,
);
await app.listen({ port: Number(process.env.PORT || 8080), host: "0.0.0.0" });
export async function shutdown() {
  process.off("SIGTERM", shutdown);
  clearInterval(worker);
  await app.close();
  await sql.end();
  redis?.disconnect();
}
process.once("SIGTERM", shutdown);
