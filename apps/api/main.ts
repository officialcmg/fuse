import Fastify from "fastify";
import cors from "@fastify/cors";
import rate from "@fastify/rate-limit";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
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
import { guard, now, route } from "./router.ts";
import {
  account,
  horizon,
  ledger,
  noOffers,
  paths,
  portfolio,
  prices,
  query,
  snapshot,
} from "./network.ts";
import { openapi } from "./schema.ts";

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
const app = Fastify({
  bodyLimit: 16384,
  trustProxy: (_address, hop) => hop === 0,
  logger: false,
});
await app.register(cors, { origin: "*", allowedHeaders: ["Content-Type"] });
await app.register(rate, { max: 60, timeWindow: 60000 });
app.addHook("onSend", async (req, res, payload) => {
  res.header("Cache-Control", "no-store");
  return payload;
});
app.setErrorHandler((e: any, req, res) => {
  const code =
    e.code === "23505"
      ? 409
      : e.statusCode === 429
        ? 429
        : e instanceof z.ZodError || e.statusCode === 400
          ? 400
          : e instanceof PaymentError
            ? 422
            : 503;
  if (code === 503)
    console.error("Request unavailable", req.routeOptions.url, e.name);
  res
    .status(code)
    .send({
      error:
        code === 409
          ? "Another payment is pending. Check its hash."
          : code === 429
            ? "Slow down and retry shortly."
            : code === 400
              ? "Invalid request. Check amounts, memo and addresses."
              : code === 422
                ? e.message
                : "Service unavailable. Check status before retrying.",
    });
});
app.get("/health/ready", { config: { rateLimit: false } }, async () => {
  await sql`select 1`;
  return { ready: true };
});
app.get("/openapi.json", async () => openapi);
app.get("/v1/assets", async () => ({ network: "public", issuers }));
app.get("/v1/balances/:source", async (req) => {
  const { source } = z.object({ source: wallet }).parse(req.params);
  const [a, l] = await Promise.all([account(source, true), ledger()]);
  const b = portfolio(a, l.reserve);
  return {
    ledger: l.ledger,
    baseReserve: fmt(l.reserve),
    balances: coins.map((coin) => ({
      coin,
      enabled: b[coin].enabled,
      available: fmt(b[coin].free),
      room: fmt(b[coin].room),
    })),
  };
});
app.post("/v1/setup", async (req) => {
  const i = setupInput.parse(req.body),
    sponsored = i.owner !== i.payer;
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
});
async function market(i: Intent) {
  const [r] = await Promise.all([prices(), noOffers(i.source)]);
  return r;
}
async function quote(raw: unknown, capacity: boolean) {
  const i = input.parse(raw),
    s = await snapshot(i);
  return route(s, i, () => market(i), paths(i.receiveAsset), capacity);
}
const costly = { config: { rateLimit: { max: 12, timeWindow: 60000 } } };
app.post("/v1/capacity", costly, async (req) => ({
  indicative: await quote(req.body, true),
}));
app.post("/v1/quotes", costly, async (req) => {
  const p = (await quote(req.body, false)) as Plan;
  const hash = hex(build(p).hash());
  const outstanding =
    await sql`select id from payments where source=${p.intent.source} and status in ('pending','unknown')`;
  check(!outstanding.length, "A payment is still pending on this account.");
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
  check(row, "Quote not found.");
  return row;
}
async function fresh(p: Plan) {
  const [s, r] = await Promise.all([
    snapshot(p.intent),
    p.legs.some((l) => l.coin !== p.intent.receiveAsset)
      ? market(p.intent)
      : undefined,
  ]);
  check(s.ledger >= p.ledger, "Stale ledger.");
  guard(p, s, r);
  await Promise.all(
    p.legs
      .filter((l) => l.coin !== p.intent.receiveAsset)
      .map(async (l) => {
        const routes = await paths(p.intent.receiveAsset)(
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
        );
      }),
  );
  check(p.expires > now() + 3, "Quote expired. Request a new quote.");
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
async function reconcile(row: any) {
  if (["failed", "confirmed", "expired"].includes(row.status)) return view(row);
  const path = "/transactions/" + row.hash;
  const overdue = now() > Number(row.expires) + 20;
  const l = overdue ? await ledger() : null;
  const tx = await query(path, true);
  let status = row.status,
    receipt: any = null;
  if (tx) {
    check(tx.hash === row.hash, "Transaction mismatch.");
    status = tx.successful ? "confirmed" : "failed";
    receipt = {
      ledger: tx.ledger,
      fee: tx.fee_charged,
      closed: tx.created_at,
      operations: [],
    };
    if (tx.successful) {
      const ops = (await query(path + "/operations?limit=100"))._embedded
        .records;
      check(ops.length === tx.operation_count, "Receipt pending.");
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
    }
  } else if (l && l.at > Number(row.expires) + 5) status = "expired";
  else if (status === "pending") status = "unknown";
  const [updated] =
    await sql`update payments set status=${status},receipt=${receipt ? sql.json(receipt) : null} where id=${row.id} and status=${row.status} returning *`;
  return view(updated ?? (await find(row.id)));
}
app.post("/v1/submit", async (req) => {
  const b = envelope.parse(req.body),
    row = await find(b.id);
  if (!["quoted", "built"].includes(row.status)) return view(row);
  const tx = verify(b.xdr, row.plan, row.plan.intent, true);
  check(hex(tx.hash()) === row.hash, "Hash mismatch.");
  await fresh(row.plan);
  const [pending] =
    await sql`update payments set status='pending' where id=${row.id} and status='built' returning *`;
  if (!pending) return view(await find(row.id));
  try {
    await fetch(horizon + "/transactions", {
      method: "POST",
      redirect: "error",
      body: new URLSearchParams({ tx: b.xdr }),
      signal: AbortSignal.timeout(12000),
    });
    return await reconcile(pending);
  } catch {
    return view(pending);
  }
});
app.get("/v1/status/:hash", async (req) => {
  const { hash } = z
    .object({ hash: z.string().regex(/^[0-9a-f]{64}$/) })
    .parse(req.params);
  const [row] = await sql`select * from payments where hash=${hash}`;
  check(row, "Unknown transaction.");
  return reconcile(row);
});
let running = false;
const worker = setInterval(async () => {
  if (running) return;
  running = true;
  try {
    const pending =
      await sql`select * from payments where status in ('pending','unknown') order by expires limit 15`;
    for (const row of pending)
      await reconcile(row).catch(() =>
        console.error("Reconciliation deferred"),
      );
    await sql`delete from payments where expires<${now() - 86400} and status not in ('pending','unknown')`;
  } catch {
    console.error("Database unavailable");
  } finally {
    running = false;
  }
}, 15000);
await app.listen({ port: Number(process.env.PORT || 8080), host: "0.0.0.0" });
process.on("SIGTERM", async () => {
  clearInterval(worker);
  await app.close();
  await sql.end();
});
