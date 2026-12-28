import {
  Asset,
  StrKey,
  MuxedAccount,
  TransactionBuilder,
  Account,
  Networks,
  Memo,
  Operation,
  Keypair,
  Transaction,
} from "@stellar/stellar-sdk";
import { z } from "zod";
export const coins = ["USDC", "XLM", "EURC", "PYUSD"] as const;
export type Coin = (typeof coins)[number];
export const issuers = {
  USDC: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  EURC: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
  PYUSD: "GDQE7IXJ4HUHV6RQHIUPRJSEZE4DRS5WY577O2FY6YQ5LVWZ7JZTU2V5",
  XLM: null,
};
export const asset = (c: Coin) =>
  c === "XLM" ? Asset.native() : new Asset(c, issuers[c]);
export const scale = 10000000n,
  max = 9223372036854775807n;
export const min = (a: bigint, b: bigint) => (a < b ? a : b);
export const positive = (a: bigint) => (a > 0n ? a : 0n);
export const routeBlockers = [
  "NO_LIQUIDITY_FOUND",
  "PRICE_LIMIT",
  "SPEND_LIMIT",
  "MARKET_OVERLAP",
] as const;
export type RouteBlocker = (typeof routeBlockers)[number];
export const errorCodes = [
  ...routeBlockers,
  "TARGET_ALREADY_MET",
  "INSUFFICIENT_FUNDS",
  "FUNDING_RESTRICTED",
  "INSUFFICIENT_XLM",
  "NO_SAFE_ROUTE",
  "MEMO_REQUIRED",
  "RECIPIENT_ASSET_DISABLED",
  "RECIPIENT_CAPACITY",
  "SENDER_ASSET_DISABLED",
  "SENDER_CAPACITY",
  "STALE_LEDGER",
  "OPEN_OFFERS",
  "ACCOUNT_NOT_FOUND",
  "UNSUPPORTED_SIGNER",
  "PRICE_DISAGREEMENT",
  "STABLECOIN_DEPEG",
  "BALANCE_CHANGED",
  "FEE_CHANGED",
  "SEQUENCE_CHANGED",
  "ROUTE_CHANGED",
  "QUOTE_EXPIRED",
  "QUOTE_NOT_FOUND",
  "PAYMENT_PENDING",
  "PAYMENT_CHECK_FAILED",
  "INVALID_REQUEST",
  "INVALID_API_KEY",
  "STATUS_NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
] as const;
export type ErrorCode = (typeof errorCodes)[number];
export class PaymentError extends Error {
  constructor(
    message: string,
    readonly code: ErrorCode = "PAYMENT_CHECK_FAILED",
    readonly blockers?: RouteBlocker[],
  ) {
    super(message);
  }
}
export function check(
  ok: unknown,
  message: string,
  code?: ErrorCode,
): asserts ok {
  if (!ok) throw new PaymentError(message, code);
}
export function units(v: string) {
  check(
    typeof v === "string" && /^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(v),
    "Use a decimal amount with up to seven places.",
  );
  const [i, f = ""] = v.split("."),
    n = BigInt(i + f.padEnd(7, "0"));
  check(n <= max, "Amount too large.");
  return n;
}
export function fmt(n: bigint) {
  check(n >= 0n && n <= max, "Invalid amount.");
  return n / scale + "." + String(n % scale).padStart(7, "0");
}
export function ceiling(n: bigint, bps: number) {
  check(
    Number.isInteger(bps) && bps >= 0 && bps <= 100,
    "Invalid price tolerance.",
  );
  return (n * (10000n + BigInt(bps))) / 10000n;
}
export function base(address: string) {
  return address.startsWith("M")
    ? MuxedAccount.fromAddress(address, "0").baseAccount().accountId()
    : address;
}
const decimal = z.string().refine((v) => {
  try {
    units(v);
    return true;
  } catch {
    return false;
  }
});
export const wallet = z
  .string()
  .refine((v) => StrKey.isValidEd25519PublicKey(v), "Use a Stellar G address.");
export const input = z
  .strictObject({
    source: wallet,
    destination: z
      .string()
      .refine(
        (v) =>
          StrKey.isValidEd25519PublicKey(v) ||
          StrKey.isValidMed25519PublicKey(v),
        "Enter a valid Stellar G or M address.",
      ),
    receiveAsset: z.enum(coins),
    receiveAmount: decimal.refine(
      (v) => /[1-9]/.test(v),
      "Enter a positive amount.",
    ),
    memo: z
      .string()
      .refine(
        (v) =>
          new TextEncoder().encode(v).length <= 28 &&
          !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v),
        "Memo must fit 28 bytes.",
      )
      .default(""),
    memoType: z.enum(["text", "id"]).default("text"),
    mode: z.enum(["single", "direct"]).default("single"),
    protect: z.partialRecord(z.enum(coins), decimal).default({}),
    exclude: z.array(z.enum(coins)).max(4).default([]),
    maxSlippageBps: z.number().int().min(0).max(100).default(75),
  })
  .refine(
    (i) =>
      (!i.destination.startsWith("M") ||
        StrKey.isValidMed25519PublicKey(i.destination)) &&
      (i.source !== base(i.destination) ||
        (i.source === i.destination &&
          (i.mode === "single" || i.exclude.includes(i.receiveAsset)))) &&
      !Object.values(issuers).some(
        (a) => a === i.source || a === base(i.destination),
      ),
    "For your own G address, use single mode for a final balance. Issuer addresses are unsupported.",
  )
  .refine(
    (i) =>
      i.memoType !== "id" ||
      (/^(0|[1-9]\d{0,19})$/.test(i.memo) &&
        BigInt(i.memo) <= 18446744073709551615n),
    "Invalid memo ID.",
  );
export type Intent = z.infer<typeof input>;
export const defaultXlmBuffer = "0.01";
export const xlmBuffer = decimal
  .default(defaultXlmBuffer)
  .describe(
    "Spendable XLM to keep after a Max payment, above the account reserve and fee bid. The larger of this amount and protect.XLM applies. Set to 0 to disable the buffer.",
  );
// Fold the Max-only setting into the protection already checked at every
// stage, including fallback routes, build, wallet review and relay.
export function withMaxBuffer(i: Intent, buffer = defaultXlmBuffer): Intent {
  if (units(buffer) <= units(i.protect.XLM ?? "0")) return i;
  return { ...i, protect: { ...i.protect, XLM: buffer } };
}
export const targetsBalance = (i: Intent) =>
  i.mode === "single" && i.source === i.destination;
export type Leg = {
  coin: Coin;
  estimate: string;
  cap: string;
  output: string;
  path: Coin[];
  bps: number;
};
export type Plan = {
  startingBalance?: string;
  intent: Intent;
  legs: Leg[];
  fee: string;
  sequence: string;
  expires: number;
  ledger: number;
  quoted: number;
};
export function tolerance(route: Coin[], limit: number) {
  return Math.min(
    limit,
    route.includes("XLM") ? 75 : route.includes("EURC") ? 30 : 10,
  );
}
export function validate(
  p: Plan,
  i: Intent,
  now = Math.floor(Date.now() / 1000),
) {
  const out = i.receiveAsset;
  if (base(i.destination) === i.source)
    check(
      i.destination === i.source &&
        (targetsBalance(i) || i.exclude.includes(out)),
      "Self-transfers must convert other assets only.",
    );
  check(canonical(p.intent) === canonical(i), "Payment details changed.");
  check(
    Number.isSafeInteger(p.expires) && p.expires > now && p.expires <= now + 90,
    "Payment expired. Refresh the quote.",
    "QUOTE_EXPIRED",
  );
  check(
    /^\d{1,6}$/.test(p.fee) && BigInt(p.fee) <= 50000n,
    "Fee outside policy.",
  );
  check(p.legs.length > 0 && p.legs.length <= 4, "Invalid source count.");
  const used = new Set(),
    markets = new Set();
  const target = targetsBalance(i);
  check(
    target === (p.startingBalance !== undefined),
    "Unexpected starting balance.",
  );
  const start = units(p.startingBalance ?? "0");
  if (target)
    check(
      units(i.receiveAmount) > start,
      "Target must exceed the current balance.",
      "TARGET_ALREADY_MET",
    );
  let total = start;
  for (const l of p.legs) {
    check(
      coins.includes(l.coin) &&
        !(target && l.coin === out) &&
        !i.exclude.includes(l.coin) &&
        !used.has(l.coin),
      "Unexpected funding asset.",
    );
    used.add(l.coin);
    const n = units(l.estimate),
      dest = units(l.output);
    check(
      n > 0n && dest > 0n && units(l.cap) === ceiling(n, l.bps),
      "Invalid spend limit.",
    );
    if (l.coin === out)
      check(
        n === dest && l.path.length === 0 && l.bps === 0,
        "Incorrect direct funds.",
      );
    else {
      const path = [l.coin, ...l.path, out];
      check(
        path.length <= 4 &&
          new Set(path).size === path.length &&
          path.every((c) => coins.includes(c)) &&
          l.bps <= tolerance(path, i.maxSlippageBps),
        "Invalid conversion.",
      );
      for (let j = 1; j < path.length; j++) {
        const key = path
          .slice(j - 1, j + 1)
          .sort()
          .join("/");
        check(!markets.has(key), "Routes share liquidity.");
        markets.add(key);
      }
    }
    total += dest;
  }
  check(
    total ===
      units(i.receiveAmount) + (target && out === "XLM" ? BigInt(p.fee) : 0n),
    "Output mismatch.",
  );
}
export function note(i: Intent) {
  return i.memoType === "id"
    ? Memo.id(i.memo)
    : i.memo
      ? Memo.text(i.memo)
      : Memo.none();
}
export function build(p: Plan, networkPassphrase: string = Networks.PUBLIC) {
  const i = p.intent;
  validate(p, i);
  const ops =
    p.legs.filter((l) => l.coin !== i.receiveAsset).length +
    Number(
      (i.mode === "single" && !targetsBalance(i)) ||
        p.legs.some((l) => l.coin === i.receiveAsset),
    );
  const b = new TransactionBuilder(new Account(i.source, p.sequence), {
    networkPassphrase,
    fee: String(BigInt(p.fee) / BigInt(ops)),
    timebounds: { minTime: 0, maxTime: p.expires },
    memo: note(i),
  });
  for (const l of p.legs) {
    if (l.coin !== i.receiveAsset)
      b.addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: asset(l.coin),
          sendMax: l.cap,
          destAsset: asset(i.receiveAsset),
          destAmount: l.output,
          destination: i.mode === "single" ? i.source : i.destination,
          path: l.path.map(asset),
        }),
      );
    else if (i.mode === "direct")
      b.addOperation(
        Operation.payment({
          asset: asset(l.coin),
          amount: l.output,
          destination: i.destination,
        }),
      );
  }
  if (i.mode === "single" && !targetsBalance(i))
    b.addOperation(
      Operation.payment({
        asset: asset(i.receiveAsset),
        amount: i.receiveAmount,
        destination: i.destination,
      }),
    );
  return b.build();
}
// Decode independently from the transaction builder. Only the reviewed operations may occur.
export function verify(
  raw: string,
  p: Plan,
  i: Intent,
  signed = false,
  passphrase: string = Networks.PUBLIC,
) {
  validate(p, i);
  const t = TransactionBuilder.fromXDR(raw, passphrase);
  check(
    t instanceof Transaction &&
      t.toXDR() === raw &&
      t.source === i.source &&
      t.sequence === String(BigInt(p.sequence) + 1n) &&
      String(t.fee) === p.fee &&
      Number(t.timeBounds?.maxTime) === p.expires &&
      Number(t.timeBounds?.minTime) === 0,
    "Unexpected envelope.",
  );
  check(
    t.memo.toXDRObject().toXDR("base64") ===
      note(i).toXDRObject().toXDR("base64"),
    "Memo changed.",
  );
  let idx = 0;
  function payment(n: string) {
    const op = t.operations[idx++];
    check(
      op?.type === "payment" &&
        !op.source &&
        op.destination === i.destination &&
        op.asset.equals(asset(i.receiveAsset)) &&
        units(op.amount) === units(n),
      "Wrong payment.",
    );
  }
  for (const l of p.legs) {
    if (l.coin === i.receiveAsset) {
      if (i.mode === "direct") payment(l.output);
      continue;
    }
    const op = t.operations[idx++];
    check(
      op?.type === "pathPaymentStrictReceive" &&
        !op.source &&
        op.sendAsset.equals(asset(l.coin)) &&
        units(op.sendMax) === units(l.cap) &&
        op.destAsset.equals(asset(i.receiveAsset)) &&
        units(op.destAmount) === units(l.output) &&
        op.destination === (i.mode === "direct" ? i.destination : i.source) &&
        op.path.length === l.path.length &&
        op.path.every((a, j) => a.equals(asset(l.path[j]))),
      "Unexpected conversion.",
    );
  }
  if (i.mode === "single" && !targetsBalance(i)) payment(i.receiveAmount);
  check(idx === t.operations.length, "Additional operation refused.");
  check(
    t.signatures.length === Number(signed) &&
      (!signed ||
        (hex(t.signatures[0].hint.value) ===
          hex(Keypair.fromPublicKey(i.source).signatureHint()) &&
          Keypair.fromPublicKey(i.source).verify(
            t.hash(),
            t.signatures[0].signature,
          ))),
    "Wrong signing key or network.",
  );
  check(
    hex(t.hash()) === hex(build(p, passphrase).hash()),
    "Unexpected transaction fields.",
  );
  return t;
}
export const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export function canonical(i: Intent) {
  return JSON.stringify({
    ...input.parse(i),
    protect: coins.map((c) => i.protect[c]),
  });
}
export const setupInput = z
  .strictObject({
    payer: wallet,
    owner: wallet,
    coin: z.enum(["USDC", "EURC", "PYUSD"]),
  })
  .refine(
    (x) => ![x.owner, x.payer].some((a) => Object.values(issuers).includes(a)),
    "Invalid setup account.",
  );
export type Setup = z.infer<typeof setupInput> & {
  sequence: string;
  expires: number;
  feePerOp: string;
};
export function setup(p: Setup, networkPassphrase: string = Networks.PUBLIC) {
  const { owner, payer, coin } = setupInput.parse({
    owner: p.owner,
    payer: p.payer,
    coin: p.coin,
  });
  const sponsored = payer !== owner;
  const t = Math.floor(Date.now() / 1000);
  check(
    p.expires > t &&
      p.expires <= t + 90 &&
      /^\d{1,5}$/.test(p.feePerOp) &&
      BigInt(p.feePerOp) <= 10000n,
    "Invalid setup.",
  );
  const b = new TransactionBuilder(new Account(payer, p.sequence), {
    networkPassphrase,
    fee: p.feePerOp,
    timebounds: { minTime: 0, maxTime: p.expires },
  });
  if (sponsored)
    b.addOperation(
      Operation.beginSponsoringFutureReserves({ sponsoredId: owner }),
    );
  b.addOperation(
    Operation.changeTrust({
      source: owner,
      asset: asset(coin),
      limit: fmt(max),
    }),
  );
  if (sponsored)
    b.addOperation(Operation.endSponsoringFutureReserves({ source: owner }));
  return b.build();
}
export function verifySetup(
  raw: string,
  p: Setup,
  signers: string[],
  network: string = Networks.PUBLIC,
) {
  const tx = TransactionBuilder.fromXDR(raw, network);
  check(
    tx instanceof Transaction &&
      tx.toXDR() === raw &&
      signers.includes(p.owner) &&
      signers.includes(p.payer) &&
      hex(tx.hash()) === hex(setup(p, network).hash()) &&
      tx.signatures.length === signers.length &&
      new Set(signers).size === signers.length &&
      signers.every(
        (s) =>
          [p.owner, p.payer].includes(s) &&
          tx.signatures.some(
            (sig) =>
              hex(sig.hint.value) ===
                hex(Keypair.fromPublicKey(s).signatureHint()) &&
              Keypair.fromPublicKey(s).verify(tx.hash(), sig.signature),
          ),
      ),
    "Unexpected setup or signature.",
  );
  return tx;
}

// Single settlement has a final payment funded partly by prior conversions.
// Counting the full final payment again would overstate the wallet debit.
export function actualDebits(
  plan: Plan,
  ops: { asset: string; debit: string; credit: string; output: string }[],
) {
  const d = plan.intent.receiveAsset;
  let index = 0;
  const debits = plan.legs.map((l) => {
    let amount = l.output;
    if (l.coin !== d || plan.intent.mode === "direct") {
      const op = ops[index++];
      check(
        op &&
          op.asset === l.coin &&
          op.output === d &&
          units(op.credit) === units(l.output) &&
          units(op.debit) > 0n &&
          units(op.debit) <= units(l.cap),
        "Unexpected ledger debit.",
      );
      amount = op.debit;
    }
    return { coin: l.coin, amount, estimate: l.estimate, cap: l.cap };
  });
  if (plan.intent.mode === "single" && !targetsBalance(plan.intent)) {
    const final = ops[index++];
    check(
      final &&
        final.asset === d &&
        final.output === d &&
        units(final.credit) === units(plan.intent.receiveAmount) &&
        units(final.debit) === units(final.credit),
      "Final transfer mismatch.",
    );
  }
  check(ops.length === index, "Operation count mismatch.");
  return debits;
}
