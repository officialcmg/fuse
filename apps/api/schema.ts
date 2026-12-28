import { z } from "zod";
import {
  xlmBuffer,
  errorCodes,
  routeBlockers,
  coins,
  input,
  setupInput,
} from "@fuse/core";
const { receiveAmount: _amount, ...maxFields } = input.shape;
export const maxInput = z.strictObject({ ...maxFields, xlmBuffer });
const schema = (s: z.ZodType) =>
  z.toJSONSchema(s, { io: "input", unrepresentable: "any" });
const str = z.string(),
  num = z.number(),
  coin = z.enum(coins),
  id = z.object({ id: z.uuid() }),
  signed = id.extend({ xdr: str }),
  tx = z.object({ hash: str }),
  operation = z.object({
    id: str,
    asset: coin,
    debit: str,
    destination: str,
    credit: str,
    output: coin,
  });
const setupDetails = z.object({ sequence: str, expires: num, feePerOp: str });
export const setupVerification = z.strictObject({
  intent: setupInput,
  details: setupDetails,
  xdr: str,
  reserve: str,
});
const setupResult = z.object({ reserve: str, signers: z.array(str) });
const plan = z.object({
  startingBalance: str
    .optional()
    .describe(
      "Existing ledger balance for a single-mode self conversion. Only the difference is swapped, plus the fee limit for XLM.",
    ),
  intent: input,
  legs: z.array(
    z.object({
      coin,
      estimate: str,
      cap: str,
      output: str,
      path: z.array(coin),
      bps: num,
    }),
  ),
  fee: str,
  sequence: str,
  expires: num,
  ledger: num,
  quoted: num,
});
const demoAmount = z.string().regex(/^(0|[1-9]\d{0,5})(\.\d{1,7})?$/);
export const demoInput = z.strictObject({
  balances: z.record(coin, demoAmount),
  receiveAsset: coin,
  receiveAmount: demoAmount.refine((v) => /[1-9]/.test(v)),
});
const status = tx.extend({
  status: z.enum([
    "quoted",
    "built",
    "unknown",
    "pending",
    "expired",
    "failed",
    "confirmed",
  ]),
  expires: num,
  receipt: z
    .object({
      ledger: num,
      fee: str,
      closed: str,
      operations: z.array(operation),
      error: str.optional(),
      expectedOperations: num.optional(),
      debits: z
        .array(z.object({ coin, amount: str, estimate: str, cap: str }))
        .optional(),
    })
    .nullable(),
});
const bodySchema = (s: z.ZodType) => ({
  "application/json": { schema: schema(s) },
});
function endpoint(
  summary: string,
  result: z.ZodType,
  body?: z.ZodType,
  param?: string,
) {
  return {
    [body ? "post" : "get"]: {
      summary,
      parameters: param
        ? [
            {
              name: param,
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ]
        : [],
      requestBody: body
        ? { required: true, content: bodySchema(body) }
        : undefined,
      responses: {
        200: { description: summary, content: bodySchema(result) },
        default: {
          description: "Request failure",
          content: bodySchema(
            z.object({
              error: str,
              code: z.enum(errorCodes),
              blockers: z.array(z.enum(routeBlockers)).optional(),
            }),
          ),
        },
      },
    },
  };
}
export const openapi = {
  openapi: "3.1.0",
  info: { title: "Fuse", version: "1.0.0" },
  servers: [{ url: "https://api.fuse.chrismg.dev" }],
  security: [{}, { developer: [] }],
  components: {
    securitySchemes: {
      developer: { type: "apiKey", in: "header", name: "X-API-Key" },
    },
  },
  paths: {
    "/v1/assets": endpoint(
      "Pinned issuers",
      z.object({ network: str, issuers: z.record(coin, str.nullable()) }),
    ),
    "/v1/prices": endpoint(
      "Indicative USD per unit of each supported asset",
      z.object({ usd: z.record(coin, str) }),
    ),
    "/v1/balances/{source}": endpoint(
      "Available after reserves",
      z.object({
        ledger: num,
        baseReserve: str,
        reserve: z.object({
          total: str,
          account: str,
          trustlines: z.array(coin),
          other: str,
          sponsoring: str,
          sponsored: str,
          sellingLiabilities: str,
        }),
        balances: z.array(
          z.object({
            coin,
            enabled: z.boolean(),
            balance: str,
            available: str,
            room: str,
          }),
        ),
      }),
      undefined,
      "source",
    ),
    "/v1/setup": endpoint(
      "Permanent setup",
      setupResult.extend({
        xdr: str,
        details: setupDetails.extend({ owner: str, payer: str, coin }),
      }),
      setupInput,
    ),
    "/v1/setup/verify": endpoint(
      "Check all signatures and current reserve before setup",
      setupResult.extend({ hash: str }),
      setupVerification,
    ),
    "/v1/capacity": endpoint(
      "Estimated payable amount and available portfolio",
      z.object({ indicative: str, portfolioUSD: str }),
      input,
    ),
    "/v1/demo": endpoint(
      "Preview live routes with simulated spendable balances. Cannot be built or submitted.",
      plan
        .pick({ legs: true, ledger: true, quoted: true, expires: true })
        .extend({
          simulation: z.literal(true),
          feeXLM: str,
          receiveAsset: coin,
          receiveAmount: str,
        }),
      demoInput,
    ),
    "/v1/quotes/max": endpoint(
      "Largest verified payment found for the selected balances",
      id.extend({ plan, hash: str }),
      maxInput,
    ),
    "/v1/quotes": endpoint(
      "Payment plan",
      id.extend({ plan, hash: str }),
      input,
    ),
    "/v1/build": endpoint("Unsigned XDR", tx.extend({ xdr: str }), id),
    "/v1/verify": endpoint(
      "Verify XDR",
      tx,
      signed.extend({ signed: z.boolean() }),
    ),
    "/v1/submit": endpoint(
      "Submit or retry identical envelope",
      status,
      signed.extend({ retry: z.boolean().optional() }),
    ),
    "/v1/status/{hash}": endpoint(
      "Settlement and operation receipt",
      status,
      undefined,
      "hash",
    ),
  },
};
