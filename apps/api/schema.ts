import { z } from "zod";
import { input, setupInput } from "@fuse/core";
const schema = (s: z.ZodType) =>
  z.toJSONSchema(s, { io: "input", unrepresentable: "any" });
const id = z.object({ id: z.uuid() }),
  signed = id.extend({ xdr: z.string() });
function endpoint(summary: string, body?: z.ZodType, param?: string) {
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
        ? {
            required: true,
            content: { "application/json": { schema: schema(body) } },
          }
        : undefined,
      responses: {
        200: { description: summary },
        default: { description: "Error message under error" },
      },
    },
  };
}
export const openapi = {
  openapi: "3.1.0",
  info: { title: "Fuse", version: "1.0.0" },
  servers: [{ url: "https://api.fuse.chrismg.dev" }],
  paths: {
    "/v1/assets": endpoint("Pinned issuers"),
    "/v1/balances/{source}": endpoint(
      "Available amounts after liabilities and reserves",
      undefined,
      "source",
    ),
    "/v1/setup": endpoint("Permanent trustline setup, unsigned", setupInput),
    "/v1/capacity": endpoint("Indicative capacity only", input),
    "/v1/quotes": endpoint("Exact receive plan, hash and id", input),
    "/v1/build": endpoint("Unsigned XDR and hash", id),
    "/v1/verify": endpoint(
      "Verify XDR and return hash",
      signed.extend({ signed: z.boolean() }),
    ),
    "/v1/submit": endpoint("Submit once and return status", signed),
    "/v1/status/{hash}": endpoint(
      "Settlement and operation receipt",
      undefined,
      "hash",
    ),
  },
};
