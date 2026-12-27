import { adapter } from "./extension-adapter.mjs";
// Offline smoke check for the real LOBSTR extension and Fuse's installed SDK.
// No phone, pairing or signing. A positive connection probe means the extension
// is installed; it does not imply that a user has granted access to a wallet.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
assert(
  process.env.LOBSTR_DIR,
  "Set LOBSTR_DIR to the extracted LOBSTR 2.2.0 extension directory",
);
const dir = resolve(process.env.LOBSTR_DIR);
const manifest = JSON.parse(
  readFileSync(resolve(dir, "manifest.json"), "utf8"),
);
assert.equal(manifest.short_name, "LOBSTR");
assert.equal(manifest.version, "2.2.0");
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.TEST_CHROMIUM,
  headless: true,
  viewport: null,
  args: [
    "--disable-extensions-except=" + dir,
    "--load-extension=" + dir,
    "--window-size=1400,900",
    "--screen-info={1600x1000}",
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
});
try {
  context.setDefaultTimeout(7000);
  await context.route("**/*", (r) =>
    new URL(r.request().url()).protocol === "chrome-extension:"
      ? r.continue()
      : r.abort(),
  );
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const popup = await context.newPage();
  await popup.goto(new URL("/index.html", worker.url()).href);
  const app = await context.newPage();
  await app.route("http://localhost:18579/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<title>Fuse</title><button>Connect</button><script type="module" src="/sdk.mjs"></script>',
    }),
  );
  await app.route("http://localhost:18579/sdk.mjs", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: readFileSync(
        "apps/web/node_modules/@lobstrco/signer-extension-api/build/index.mjs",
        "utf8",
      ),
    }),
  );
  await app.goto("http://localhost:18579/");
  await app.addScriptTag({ content: adapter });
  const info = await app.evaluate(async () => {
    const sdk = await import("/sdk.mjs");
    return {
      networks: await sdk.getSupportedNetworks(),
      connected: await sdk.isConnected(),
    };
  });
  assert.equal(info.connected, true);
  const stellar = info.networks.find((entry) => entry.network === "stellar");
  assert(stellar?.available && stellar.signTypes.includes("transaction"));
  assert.equal(stellar.broadcaster, "dapp");
  await popup.getByText("Welcome to LOBSTR", { exact: true }).waitFor();
  await popup.close();
  await app.evaluate(
    () =>
      (document.querySelector("button").onclick = () => {
        window.outcome = window.fuse.connect("LOBSTR").then(
          (pub) => (pub ? "key" : "empty"),
          () => "rejected",
        );
      }),
  );
  const promptPromise = context.waitForEvent("page");
  await app.locator("button").click();
  const prompt = await promptPromise;
  assert.equal(new URL(prompt.url()).host, new URL(worker.url()).host);

  await prompt
    .getByText("Scan the code with the LOBSTR app.", { exact: true })
    .waitFor();
  await prompt.close();
  const outcome = await app.evaluate(() =>
    Promise.race([
      window.outcome,
      new Promise((r) => setTimeout(() => r("timeout"), 5000)),
    ]),
  );
  assert.equal(outcome, "rejected");
  console.log(
    "LOBSTR 2.2.0 Stellar support, phone-pairing prompt and cancellation verified. Wallet approval and signature still require the mobile app.",
  );
} finally {
  await context.close();
}
