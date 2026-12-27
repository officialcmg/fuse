import { adapter } from "./extension-adapter.mjs";
// Offline checks with Varial's released Chrome build and the same SDK as Fuse.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
assert(
  process.env.VARIAL_DIR,
  "Set VARIAL_DIR to the extracted Varial 5.55.0 directory",
);
const dir = resolve(process.env.VARIAL_DIR);
const manifest = JSON.parse(
  readFileSync(resolve(dir, "manifest.json"), "utf8"),
);
assert.equal(manifest.name, "Varial Wallet");
assert.equal(manifest.version, "5.55.0");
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
  const popup = await context.newPage();
  await popup.goto(new URL("/index.html", worker.url()).href);
  await popup.getByText("Create new wallet", { exact: true }).waitFor();
  const app = await context.newPage();
  await app.route("http://localhost:18579/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: "<title>Fuse</title><button>Request</button>",
    }),
  );
  await app.goto("http://localhost:18579/");
  await app.addScriptTag({ content: adapter });
  await app.addScriptTag({
    path: "apps/web/node_modules/@stellar/varial-sdk/build/index.min.js",
  });
  assert.equal(
    await app.evaluate(
      async () => (await window.freighterApi.isConnected()).isConnected,
    ),
    true,
  );
  await app.evaluate(() => {
    document.querySelector("button").onclick = () => {
      window.outcome = window.fuse.connect("Varial").then(
        () => false,
        () => true,
      );
    };
  });
  const waiting = context.waitForEvent("page");
  await app.locator("button").click();
  const prompt = await waiting;
  await prompt.getByText("Create new wallet", { exact: true }).waitFor();
  assert.equal(new URL(prompt.url()).host, new URL(worker.url()).host);
  await prompt.close();
  assert.equal(
    await app.evaluate(async () => {
      return Promise.race([
        window.outcome,
        new Promise((r) => setTimeout(() => r(false), 5000)),
      ]);
    }),
    true,
  );
  console.log(
    "Varial 5.55.0 extension detection, onboarding and cancelled access verified.",
  );
} finally {
  await context.close();
}
