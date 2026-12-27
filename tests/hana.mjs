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
  process.env.HANA_DIR,
  "Set HANA_DIR to the extracted Hana Wallet 5.17.0.0 folder.",
);
const dir = resolve(process.env.HANA_DIR);
const manifest = JSON.parse(
  readFileSync(resolve(dir, "manifest.json"), "utf8"),
);
assert.equal(manifest.name, "Hana Wallet");
assert.equal(manifest.version, "5.17.0.0");
assert.equal(
  process.env.HANA_ACCEPT_TERMS,
  manifest.version,
  "Set HANA_ACCEPT_TERMS=5.17.0.0 only after agreeing to Hana Wallet terms and privacy policy.",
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
  assert.equal(
    process.env.HANA_CONFIRM_DISPOSABLE_BACKUP,
    "yes",
    "Allow in-page confirmation of the disposable wallet only.",
  );
  await p.goto(new URL("/main.html", worker.url()).href);
  const click = (page, t) => page.getByText(t, { exact: true }).last().click();
  await p.getByText("Send email", { exact: true }).waitFor();
  await p.mouse.click(767, 582);
  await click(p, "New seed phrase account");
  const pw = crypto.randomUUID() + "A7!";
  await p.locator("[type=password]").nth(1).waitFor();
  for (const i of await p.locator("[type=password]").all()) await i.fill(pw);
  await click(p, "Continue");
  await p.locator("input").nth(11).waitFor();
  await p.waitForFunction(
    () => document.querySelectorAll("input").length === 12,
  );
  await p.evaluate(async () => {
    // Stay entirely inside the new temporary browser profile. Never return, log or persist recovery material.
    const inputs = () => Array.from(document.querySelectorAll("input"));
    const words = new Map(
      inputs().map((e) => [e.previousElementSibling.innerText, e.value]),
    );
    if (words.size !== 12) throw Error("Unexpected backup form");
    document.querySelector("a").click();
    for (let j = 0; j < 4; j++) {
      await new Promise((r) => setTimeout(r, 1400));
      if (inputs().length !== 4) break;
      const pick = inputs().find(
        (e) => words.get(e.previousElementSibling.innerText) === e.value,
      );
      if (!pick) throw Error("Missing backup option");
      pick.previousElementSibling.click();
    }
    words.clear();
  });
  await p.getByRole("button", { name: "Accept & continue" }).waitFor();
  await p.evaluate(() => {
    for (const e of document.querySelectorAll("div"))
      if (e.clientHeight > 100 && e.scrollHeight > e.clientHeight)
        e.scrollTop = e.scrollHeight;
  });
  await p.getByRole("button", { name: "Accept & continue" }).click();
  await p
    .getByText(/Welcome.*to Hana/i)
    .first()
    .waitFor();
  const app = await context.newPage();
  await app.route("https://fuse.test/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: "<title>Fuse</title><button>Request</button>",
    }),
  );
  const openPopup = async () => {
    await app.waitForTimeout(700);
    const pop = await context.newPage();
    await pop.goto(new URL("/popup.html", worker.url()).href);
    return pop;
  };
  async function request(raw, decline = false) {
    await app.evaluate((xdr) => {
      document.querySelector("button").onclick = () => {
        window.result = (
          xdr
            ? window.fuse.sign(window.connected, xdr)
            : window.fuse.connect("Hana").then((c) => (window.connected = c))
        ).then(
          (value) => ({ ok: true, value }),
          () => ({ ok: false }),
        );
      };
    }, raw);
    await app.click("button");
    if (raw) {
      const pop = await openPopup();
      await click(pop, decline ? "Cancel" : "Sign");
    }
  }
  const outcome = () =>
    app.evaluate(() =>
      Promise.race([
        window.result,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Hana timed out")), 8000),
        ),
      ]),
    );
  for (const step of ["Authorize", "Enable", "Connect"]) {
    await app.goto("https://fuse.test/");
    await app.addScriptTag({ content: adapter });
    await app.waitForFunction(() => !!window.hanaWallet?.stellar);
    await request();
    if (step === "Connect") break;
    const pop = await openPopup();
    if (step === "Authorize")
      await pop.locator("input[type=checkbox]").evaluate((e) => e.click());
    await click(pop, step);
    await app.waitForTimeout(800);
  }
  const connected = await outcome();
  assert.equal(connected.ok, true);
  assert.equal(connected.value.name, "Hana");
  const destination = Keypair.random().publicKey();
  for (const mode of ["single", "direct"]) {
    const plan = extensionPlan(connected.value.address, destination, mode);
    const tx = build(plan);
    assert.equal(tx.operations.length, 4);
    await request(tx.toXDR());
    const signed = await outcome();
    assert.equal(signed.ok, true);
    assert.equal(
      hex(verify(signed.value, plan, plan.intent, true).hash()),
      hex(tx.hash()),
    );
    if (mode === "direct") {
      await request(tx.toXDR(), true);
      assert.equal((await outcome()).ok, false);
    }
  }
  console.log(
    "Hana Wallet verified Fuse connection, both delivery modes and signature rejection.",
  );
} finally {
  await context.close();
}
