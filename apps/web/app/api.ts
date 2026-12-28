import type { ErrorCode, RouteBlocker } from "@fuse/core";
const descriptions: Record<RouteBlocker, string> = {
  NO_LIQUIDITY_FOUND: "missing liquidity",
  PRICE_LIMIT: "price limits",
  SPEND_LIMIT: "spending limits",
  MARKET_OVERLAP: "overlapping markets",
};
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | undefined,
    message: string,
    blockers?: RouteBlocker[],
  ) {
    const causes =
      code === "NO_SAFE_ROUTE" && Array.isArray(blockers)
        ? blockers.map((c) => descriptions[c]).filter(Boolean)
        : [];
    super(
      causes.length
        ? "No safe route. The routes checked ran into " +
            causes.join(", ") +
            ". Try another funding mix or a smaller payment."
        : message,
    );
  }
}
const host = process.env.NEXT_PUBLIC_API_URL || "https://api.fuse.chrismg.dev";
export async function api(path: string, data?: unknown) {
  const res = await fetch(host + "/v1/" + path, {
    signal: AbortSignal.timeout(24000),
    ...(data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {}),
  });
  if (res.status === 404 && path.startsWith("status/"))
    throw Error(
      "Fuse has no record of this hash. Check the transaction on Stellar before taking further action.",
    );
  const value = await res.json();
  if (!res.ok)
    throw new ApiError(
      value.code,
      value.error || "Request failed.",
      value.blockers,
    );
  return value;
}
