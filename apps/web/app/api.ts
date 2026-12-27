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
  if (!res.ok) throw Error(value.error || "Request failed.");
  return value;
}
