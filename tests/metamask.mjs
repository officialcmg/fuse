// Offline integration with a disposable, unfunded account. Never relay these fixtures.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { build, verify, hex } from "@fuse/core";
import { adapter } from "./extension-adapter.mjs";
import { extensionPlan } from "./extension-plan.mjs";
assert(
  process.env.METAMASK_DIR,
  "Set METAMASK_DIR to the extracted MetaMask extension",
);
const dir = resolve(process.env.METAMASK_DIR);
const manifest = JSON.parse(
  readFileSync(resolve(dir, "manifest.json"), "utf8"),
);
assert.equal(manifest.version, "13.61.1.0");
assert.equal(
  process.env.METAMASK_ACCEPT_TERMS,
  manifest.version,
  "Review MetaMask’s terms and explicitly opt in with METAMASK_ACCEPT_TERMS=13.61.1.0",
);
const headless = process.env.HEADFUL !== "1";
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.TEST_CHROMIUM,
  viewport: null,
  headless,
  args: [
    "--disable-extensions-except=" + dir,
    "--load-extension=" + dir,
    "--window-size=1400,900",
    "--screen-info={1600x1000}",
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
});
try {
  ctx.setDefaultTimeout(12000);
  await ctx.route("**/*", (r) =>
    new URL(r.request().url()).protocol === "chrome-extension:"
      ? r.continue()
      : r.abort(),
  );
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const p = await ctx.newPage();
  await p.goto(new URL("/home.html", worker.url()).href);
  const click = async (match) => p.getByText(match).first().click();
  const pw = crypto.randomUUID() + "aA2!";
  await click(/^Create a new wallet$/);
  await click(/^Use Secret Recovery Phrase$/);
  await p.locator("input").first().fill(pw);
  await p.locator("input").nth(1).fill(pw);
  await click(/If I lose this password/);
  await click(/^Create password$/);
  await click(/^Maybe later$/);
  await click(/^Remind me later$/);
  await p
    .getByText(/^Continue$/)
    .first()
    .waitFor();
  for (const item of await p.locator("input[type=checkbox]").all())
    if (await item.isChecked()) await item.uncheck();
  await click(/^Continue$/);
  await click(/^Open wallet$/);
  await p.waitForTimeout(1500);
  const site = await ctx.newPage();
  await site.route("https://fuse.test/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: "<title>Fuse</title><button>Request</button>",
    }),
  );
  await site.goto("https://fuse.test/");
  await site.bringToFront();
  await site.waitForFunction(() => !!window.ethereum?.isMetaMask);
  await site.waitForTimeout(600);
  await site.addScriptTag({ content: adapter });
  async function request(raw, decline = false) {
    await site.evaluate((xdr) => {
      document.querySelector("button").onclick = () => {
        window.response = (
          xdr
            ? window.fuse.sign(window.connected, xdr)
            : window.fuse
                .connect("MetaMask")
                .then((c) => (window.connected = c))
        ).then(
          (value) => ({ ok: true, value }),
          () => ({ ok: false }),
        );
      };
    }, raw);
    const pending = ctx
      .waitForEvent("page", { timeout: headless ? 3000 : 12000 })
      .catch(() => null);
    await site.locator("button").click();
    let prompt = await pending;
    // Headless Chromium sometimes leaves the request pending in the extension.
    if (!prompt && headless) {
      console.log("Opening the pending request in MetaMask’s side panel.");
      prompt = await ctx.newPage();
      await prompt.goto(new URL("/sidepanel.html", worker.url()).href);
    }
    assert(prompt, "MetaMask did not open its approval window.");
    await prompt.waitForURL((url) => url.host === new URL(worker.url()).host);
    await prompt
      .getByText(!raw ? /^Connect$/ : decline ? /^Cancel$/ : /^Confirm$/)
      .last()
      .click();
    return site.evaluate(() =>
      Promise.race([
        window.response,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("MetaMask timed out")), 8000),
        ),
      ]),
    );
  }
  const connected = await request();
  assert(connected.ok);
  const destination = Keypair.random().publicKey();
  for (const mode of ["single", "direct"]) {
    const plan = extensionPlan(connected.value.address, destination, mode);
    const tx = build(plan);
    assert.equal(tx.operations.length, 4);
    const result = await request(tx.toXDR());
    assert(result.ok);
    assert.equal(
      hex(verify(result.value, plan, plan.intent, true).hash()),
      hex(tx.hash()),
    );
    if (mode === "direct")
      assert.equal((await request(tx.toXDR(), true)).ok, false);
  }
  console.log("MetaMask verified both delivery modes and signature rejection.");
} finally {
  await ctx.close();
}
