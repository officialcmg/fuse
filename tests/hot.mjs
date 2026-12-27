// Optional signing test with a new, unfunded wallet in a disposable browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { Keypair } from "@stellar/stellar-sdk";
import { build, verify, hex } from "@fuse/core";
import { adapter } from "./extension-adapter.mjs";
import { extensionPlan } from "./extension-plan.mjs";
assert(
  process.env.HOT_DIR,
  "Set HOT_DIR to the extracted HOT Wallet 1.0.142 folder.",
);
const dir = resolve(process.env.HOT_DIR);
const manifest = JSON.parse(
  readFileSync(resolve(dir, "manifest.json"), "utf8"),
);
assert.equal(manifest.name, "HOT Wallet");
assert.equal(manifest.version, "1.0.142");
assert.equal(
  process.env.HOT_ACCEPT_TERMS,
  manifest.version,
  "Set HOT_ACCEPT_TERMS=1.0.142 only after agreeing to HOT Wallet terms and privacy policy.",
);
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.TEST_CHROMIUM,
  headless: true,
  viewport: null,
  args: [
    "--window-size=1400,900",
    "--screen-info={1600x1000}",
    "--disable-extensions-except=" + dir,
    "--load-extension=" + dir,
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
});
try {
  context.setDefaultTimeout(9000);
  await context.route("**/*", (r) =>
    new URL(r.request().url()).protocol === "chrome-extension:"
      ? r.continue()
      : r.abort(),
  );
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const p = await context.newPage();
  await p.goto(new URL("/index.html", worker.url()).href);
  const click = (page, text) =>
    page.getByText(text, { exact: true }).last().click();
  await click(p, "Create new account");
  await p.locator("input[type=checkbox]").evaluate((el) => el.click());
  await click(p, "Continue");
  await click(p, "Skip");
  await p.getByText("Tokens", { exact: true }).first().waitFor();
  const app = await context.newPage();
  await app.route("https://fuse.test/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: "<title>Fuse</title><button>Request</button>",
    }),
  );
  await app.goto("https://fuse.test/");
  await app.addScriptTag({ content: adapter });
  await app.waitForFunction(() => !!window.hotExtension);
  async function request(raw, decline = false) {
    await app.evaluate((xdr) => {
      document.querySelector("button").onclick = () => {
        window.result = (
          xdr
            ? window.fuse.sign(window.connected, xdr)
            : window.fuse.connect("HOT").then((c) => (window.connected = c))
        ).then(
          (value) => ({ ok: true, value }),
          () => ({ ok: false }),
        );
      };
    }, raw);
    const waiting = context.waitForEvent("page");
    await app.click("button");
    const prompt = await waiting;
    assert.equal(new URL(prompt.url()).host, new URL(worker.url()).host);
    await click(prompt, !raw ? "Connect" : decline ? "Reject" : "Approve");
    return app.evaluate(() =>
      Promise.race([
        window.result,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("HOT timed out")), 8000),
        ),
      ]),
    );
  }
  const connected = await request();
  assert.equal(connected.ok, true);
  assert.equal(connected.value.name, "HOT");
  const destination = Keypair.random().publicKey();
  for (const mode of ["single", "direct"]) {
    const plan = extensionPlan(connected.value.address, destination, mode);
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
    "HOT Wallet verified Fuse connection, both delivery modes and signature rejection.",
  );
} finally {
  await context.close();
}
