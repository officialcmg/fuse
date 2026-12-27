import { adapter } from "./extension-adapter.mjs";
import { extensionPlan } from "./extension-plan.mjs";
// Optional offline check of the published Rabet extension. No existing profile,
// funded signer, remote site, user-supplied key or submission endpoint is used.
import { chromium } from "playwright";
import { Keypair } from "@stellar/stellar-sdk";
import { build, verify, hex } from "@fuse/core";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

assert(
  process.env.RABET_DIR,
  "Set RABET_DIR to the extracted Rabet 1.8.0 directory",
);
const dir = resolve(process.env.RABET_DIR);
const manifest = JSON.parse(
  readFileSync(resolve(dir, "manifest.json"), "utf8"),
);
assert.equal(manifest.name, "Rabet");
assert.equal(manifest.version, "1.8.0");
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.TEST_CHROMIUM,
  viewport: null,
  headless: true,
  args: [
    "--disable-extensions-except=" + dir,
    "--load-extension=" + dir,
    "--window-size=1400,900",
    "--screen-info={1600x1000}",
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
});
try {
  context.setDefaultTimeout(8000);
  await context.route("**/*", (route) =>
    new URL(route.request().url()).protocol === "chrome-extension:"
      ? route.continue()
      : route.abort(),
  );
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const onboarding = await context.newPage();
  await onboarding.goto(new URL("/dist/popup.html", worker.url()).href);
  const click = (p, name) => p.getByText(name, { exact: true }).last().click();
  await click(onboarding, "Get Started");
  await click(onboarding, "Launch the App");
  const password = crypto.randomUUID() + "Aa4!";
  await onboarding.getByPlaceholder("Password", { exact: true }).fill(password);
  await onboarding
    .getByPlaceholder("Confirm Password", { exact: true })
    .fill(password);
  await click(onboarding, "Continue");
  await click(onboarding, "Import Wallet");
  const key = Keypair.random();
  const source = key.publicKey();
  await onboarding.getByPlaceholder("S...", { exact: true }).fill(key.secret());
  await click(onboarding, "Import");
  await onboarding.getByText("Main Network", { exact: true }).first().waitFor();

  const app = await context.newPage();
  await app.route("http://localhost:18579/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Fuse</title><button>Request</button>",
    }),
  );
  await app.goto("http://localhost:18579/");
  await app.addScriptTag({ content: adapter });
  await app.waitForFunction(() => !!window.rabet);
  async function request(action, xdr) {
    await app.evaluate((raw) => {
      document.querySelector("button").onclick = () => {
        window.result = (
          raw
            ? window.fuse.sign(window.connected, raw)
            : window.fuse.connect("Rabet").then((c) => (window.connected = c))
        ).catch(() => null);
      };
    }, xdr);
    const ready = context.waitForEvent("page");
    await app.locator("button").click();
    const popup = await ready;
    const unlock = popup.locator('input[type="password"]');
    await unlock
      .or(popup.getByText(action, { exact: true }))
      .first()
      .waitFor();
    if (await unlock.isVisible()) {
      await unlock.fill(password);
      await click(popup, "Unlock");
    }
    await click(popup, action);
    return app.evaluate(() => window.result);
  }
  assert.equal((await request("Connect")).address, source);
  const destination = Keypair.random().publicKey();
  for (const mode of ["single", "direct"]) {
    const plan = extensionPlan(source, destination, mode);
    const original = build(plan);
    assert.equal(original.operations.length, 4);
    const xdr = await request("Confirm", original.toXDR());
    assert.equal(
      hex(verify(xdr, plan, plan.intent, true).hash()),
      hex(original.hash()),
    );
    if (mode === "direct")
      assert.equal(await request("Reject", original.toXDR()), null);
  }
  console.log(
    "Rabet 1.8.0 extension verified both delivery modes and rejected the declined request.",
  );
} finally {
  await context.close();
}
