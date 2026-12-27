import { StrKey } from "@stellar/stellar-sdk";
import { fmt, input, max, units, type Plan } from "@fuse/core";
import { ledger, paths, prices } from "./network.ts";
import { route, table } from "./router.ts";
import { demoInput } from "./schema.ts";

// Internal placeholders for Intent validation only. Neither account is looked
// up, returned, persisted or used to construct a transaction.
const source = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
const destination = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 2));
export async function preview(raw: unknown) {
  const { balances, ...request } = demoInput.parse(raw);
  const intent = input.parse({ ...request, source, destination });
  const l = await ledger();
  const snapshot = {
    ...l,
    sequence: "0",
    required: false,
    funds: table((c) => {
      const free = units(balances[c]);
      return { enabled: true, free, room: max - free };
    }),
    recipient: table(() => ({ enabled: true, free: 0n, room: max })),
  };
  const {
    legs,
    fee,
    ledger: sequence,
    quoted,
    expires,
  } = (await route(
    snapshot,
    intent,
    prices,
    paths(intent.receiveAsset, l.ledger),
  )) as Plan;
  return {
    simulation: true,
    ...request,
    legs,
    feeXLM: fmt(BigInt(fee)),
    ledger: sequence,
    quoted,
    expires,
  };
}
