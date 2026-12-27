// Optional offline integration with Google's published xBull Wallet build.
// Generate disposable credentials in memory. Never relay a signed fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { adapter } from "./extension-adapter.mjs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { Keypair } from "@stellar/stellar-sdk";
import { build, verify, hex } from "@fuse/core";
import { extensionPlan } from "./extension-plan.mjs";

assert(
  process.env.XBULL_DIR,
  "Set XBULL_DIR to the extracted xBull Wallet 1.40.0 directory",
);
const dir = resolve(process.env.XBULL_DIR);
const manifest = JSON.parse(
  readFileSync(resolve(dir, "manifest.json"), "utf8"),
);
assert.equal(manifest.name, "xBull Wallet");
assert.equal(manifest.version, "1.40.0");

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
  await context.route("**/*", (r) =>
    new URL(r.request().url()).protocol === "chrome-extension:"
      ? r.continue()
      : r.abort(),
  );
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const onboarding = await context.newPage();
  await onboarding.goto(new URL("/index.html", worker.url()).href);
  const click = (page, label) =>
    page.getByText(label, { exact: true }).first().click();
  await click(onboarding, "Import Secret Key");
  const password = crypto.randomUUID() + "Aa7!";
  await onboarding
    .getByPlaceholder("Password (min 8 characters)")
    .fill(password);
  await click(onboarding, "Continue");
  const key = Keypair.random(),
    source = key.publicKey();
  await onboarding.getByPlaceholder("Write your secret key").fill(key.secret());
  await onboarding.getByPlaceholder("Type again your password").fill(password);
  await click(onboarding, "Confirm");
  await onboarding.getByText("Main Network", { exact: true }).first().waitFor();

  const app = await context.newPage();
  await app.route("http://localhost:18579/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: "<title>Fuse</title><button>Request</button>",
    }),
  );
  await app.goto("http://localhost:18579/");
  await app.addScriptTag({ content: adapter });
  await app.waitForFunction(() => !!window.xBullSDK);
  async function request(raw, decline = false) {
    await app.evaluate((xdr) => {
      document.querySelector("button").onclick = () => {
        window.result = (
          xdr
            ? window.fuse.sign(window.connected, xdr)
            : window.fuse.connect("xBull").then((c) => (window.connected = c))
        ).then(
          (value) => ({ ok: true, value }),
          () => ({ ok: false }),
        );
      };
    }, raw);
    const ready = context.waitForEvent("page");
    await app.locator("button").click();
    const popup = await ready;
    if (!raw) await click(popup, "Confirm");
    else if (decline) await click(popup, "Reject");
    else {
      await click(popup, "Accept");
      await popup.getByPlaceholder("Write here...").fill(password);
      await click(popup, "Confirm");
    }
    return app.evaluate(() =>
      Promise.race([
        window.result,
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error("xBull did not return a result")),
            8000,
          ),
        ),
      ]),
    );
  }
  const connected = await request();
  assert.equal(connected.ok, true);
  assert.equal(connected.value.address, source);
  const destination = Keypair.random().publicKey();
  for (const mode of ["single", "direct"]) {
    const plan = extensionPlan(source, destination, mode);
    const tx = build(plan);
    assert.equal(tx.operations.length, 4);
    const signed = await request(tx.toXDR());
    assert.equal(signed.ok, true);
    assert.equal(
      hex(verify(signed.value, plan, plan.intent, true).hash()),
      hex(tx.hash()),
    );
    if (mode === "direct")
      assert.equal((await request(tx.toXDR(), true)).ok, false);
  }
  console.log(
    "xBull Wallet 1.40.0 verified Fuse connection, both delivery modes and signature rejection.",
  );
} finally {
  await context.close();
}
