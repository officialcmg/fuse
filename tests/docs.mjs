// Test the rendered guide, including keyboard and narrow-screen access.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { tsImport } from "tsx/esm/api";
const { openapi } = await tsImport("../apps/api/schema.ts", import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const site = new URL(process.env.SITE ?? "http://localhost:18578").origin;
try {
  const page = await browser.newPage({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(site + "/docs", { waitUntil: "networkidle" });
  const urls = await page
    .getByRole("navigation", { name: "Documentation", exact: true })
    .locator("a")
    .evaluateAll((links) => links.map((link) => link.href));
  assert.equal(urls.length, 9);
  const visited = new Map(),
    targets = new Set();
  for (const url of urls) {
    assert.equal((await page.goto(url)).status(), 200);
    await page.locator("main h1").waitFor();
    const { ids, links } = await page.evaluate(() => ({
      ids: Array.from(document.querySelectorAll("[id]"), (el) => el.id),
      links: Array.from(document.querySelectorAll("a[href]"), (el) => el.href),
    }));
    if (new URL(url).pathname === "/docs/api") {
      const listed = await page
        .locator("main a [data-method]")
        .evaluateAll((nodes) =>
          nodes.map(
            (el) =>
              el.dataset.method + " /v1" + el.nextElementSibling.textContent,
          ),
        );
      const expected = Object.entries(openapi.paths).flatMap(
        ([path, methods]) =>
          Object.keys(methods).map(
            (method) => method.toUpperCase() + " " + path,
          ),
      );
      assert.deepEqual(listed.sort(), expected.sort());
    }
    visited.set(url, ids);
    for (const href of links)
      if (href.startsWith(site + "/docs")) targets.add(href);
    for (const width of [1360, 850, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        url + " overflow at " + width,
      );
    }
  }
  for (const link of targets) {
    const [path, anchor] = link.split("#");
    assert(visited.has(path), link);
    if (anchor) assert(visited.get(path).includes(anchor), link);
  }
  await page.goto(site + "/docs", { waitUntil: "networkidle" });
  await page.goto(site + "/docs/quotes");
  await page
    .locator("pre")
    .filter({ hasText: "INSUFFICIENT_FUNDS" })
    .first()
    .waitFor();
  const blocker = page.locator("#no-safe-route");
  await blocker.waitFor();
  await page
    .getByText(/No safe route. Check available balances/)
    .first()
    .waitFor();
  const mode = page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "mode", exact: true }) });
  assert.deepEqual(await mode.locator("code").allTextContents(), [
    "mode",
    "single",
    "direct",
  ]);
  await mode.getByRole("link", { name: "Compare delivery modes" }).click();
  await page.waitForURL(site + "/docs/quotes#modes");
  assert.equal(
    await page.locator("h2:target").textContent(),
    "Single or direct delivery",
  );
  const memo = page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "memoType", exact: true }) });
  assert.deepEqual(await memo.locator("code").allTextContents(), [
    "memoType",
    "text",
    "id",
    "memo",
    '"0"',
  ]);
  await memo.getByRole("link", { name: "See memo examples" }).click();
  await page.waitForURL(site + "/docs/quotes#memos");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("dialog").getByText("Quickstart").click();
  await page.waitForURL(site + "/docs/quickstart", {
    waitUntil: "networkidle",
  });
  await page.keyboard.press("Control+k");
  await page.getByLabel("Search terms").fill("unknown");
  await page.keyboard.press("Enter");
  await page.waitForURL(site + "/docs/recovery", { waitUntil: "networkidle" });
  await page.goto(site + "/docs", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "cURL" }).click();
  const code = page.locator("pre:visible code").first();
  assert.match(await code.innerText(), /^curl -fsS/);
  await page.getByRole("button", { name: "Wrap lines" }).first().click();
  assert.equal(
    await code.evaluate((el) => getComputedStyle(el).whiteSpace),
    "pre-wrap",
  );
  await page.getByRole("button", { name: "Copy code" }).first().click();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    await code.textContent(),
  );
  await page.getByRole("button", { name: "JavaScript" }).click();
  assert((await page.locator("pre:visible .hljs-keyword").count()) > 0);
  assert.deepEqual(errors, []);
  console.log(
    "Docs navigation, anchors, search, code tabs, wrapping, copying and responsive layouts passed",
  );
} finally {
  await browser.close();
}
