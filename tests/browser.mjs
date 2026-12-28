import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
  // Capture the SDK queue locally. Never send test payment links to analytics.
  await page.route("**/_vercel/insights/script.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "" }),
  );
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  const site = new URL(process.env.SITE || "http://localhost:18576").origin;
  await page.goto(site, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: /Many balances/ }).waitFor();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  assert.equal(await page.getByRole("link", { name: "Try demo" }).count(), 0);
  const slider = page.getByRole("slider");
  await slider.press("ArrowRight");
  assert.equal(await slider.inputValue(), "21");
  await page.locator("summary").first().click();
  assert.equal(await page.locator("details[open]").count(), 1);
  await page.getByRole("link", { name: /Send a payment/ }).click();
  await page.waitForURL(site + "/app");
  const amount = page.locator("#payment-amount");
  await page.getByText("Recipient receives", { exact: true }).click();
  assert(await amount.evaluate((e) => e === document.activeElement));
  await amount.fill("15.25");
  assert.equal(await amount.inputValue(), "15.25");
  await page.goto(site + "/?to=example&asset=EURC&amount=4.56", {
    waitUntil: "networkidle",
  });
  assert.equal(new URL(page.url()).pathname, "/app");
  assert.equal(await amount.inputValue(), "4.56");
  if (await page.locator("script[data-sdkn]").count()) {
    const analytics = await page.evaluate(() => {
      const filter = window.vaq.find(([key]) => key === "beforeSend")[1];
      return [
        filter({ type: "pageview", url: location.href + "#private" }),
        filter({ type: "pageview", url: "/app/private" }),
        filter({ type: "event", url: location.href }),
        ...window.vaq.filter(([key]) => key === "pageview"),
      ];
    });
    assert.deepEqual(analytics, [
      { type: "pageview", url: site + "/app" },
      null,
      null,
      ["pageview", { route: "/app", path: "/app" }],
    ]);
  }
  assert.equal(
    await page.getByLabel("Recipient address").inputValue(),
    "example",
  );
  assert.equal(await page.locator(".asset select").inputValue(), "EURC");
  await page.goto(site + "/app", { waitUntil: "networkidle" });
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    await page.screenshot({ path: "/tmp/fuse-" + width + ".png" });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  const calls = [];
  let release;
  const delayed = new Promise((r) => {
    release = r;
  });
  await page.route("**/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    calls.push(path);
    if (path !== "/v1/demo") return route.abort();
    const { balances, receiveAsset, receiveAmount, ...unexpected } =
      req.postDataJSON();
    assert.deepEqual(unexpected, {});
    assert.equal(balances.XLM, "50");
    if (receiveAmount === "15") await delayed;
    const headers = { "access-control-allow-origin": "*" };
    if (receiveAmount === "99")
      return route.fulfill({
        status: 422,
        headers,
        json: {
          code: "NO_SAFE_ROUTE",
          error: "No safe route.",
          blockers: ["PRICE_LIMIT", "SPEND_LIMIT"],
        },
      });
    return route.fulfill({
      headers,
      json: {
        simulation: true,
        receiveAsset,
        receiveAmount,
        ledger: 42,
        feeXLM: "0.0001",
        expires: Math.floor(Date.now() / 1000) + 75,
        legs: [
          {
            coin: receiveAsset,
            estimate: receiveAmount,
            cap: receiveAmount,
            output: receiveAmount,
            path: [],
          },
        ],
      },
    });
  });
  await page.getByRole("link", { name: "Try demo" }).click();
  const total = page.locator(".demo-total strong");
  await total.waitFor();
  assert.equal(await total.innerText(), "20 USDC");
  assert.equal(await page.getByText(/Sign and send|Connect wallet/).count(), 0);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  const started = page.waitForRequest((r) => r.url().endsWith("/v1/demo"));
  await page.getByRole("button", { name: "15", exact: true }).click();
  await started;
  await page.getByRole("button", { name: "5", exact: true }).click();
  await total.waitFor();
  const slow = page.waitForResponse((r) => r.url().endsWith("/v1/demo"));
  release();
  await (await slow).finished();
  await page.waitForLoadState("networkidle");
  assert.equal(await total.innerText(), "5 USDC");
  await page.getByLabel("USDC balance").fill("6");
  assert.equal(await total.count(), 0);
  await page.getByLabel("Recipient receives").fill("99");
  await page.getByText("Preview route").click();
  await page.getByText(/price limits, spending limits/).waitFor();
  await page.getByRole("button", { name: "Reset" }).click();
  await total.waitFor();
  assert.equal(await page.getByLabel("USDC balance").inputValue(), "8");
  assert.deepEqual([...new Set(calls)], ["/v1/demo"]);
  await page.getByText("Back to app").click();
  await page.waitForURL(site + "/app");
  await page.unroute("**/v1/**");
  await page.getByText("Add memo").click();
  await page.getByPlaceholder("Enter memo").fill("Invoice");
  await page.getByLabel("Payment settings").click();
  await page.getByLabel("Keep EURC").fill("3");
  await page.getByText("Done").click();
  await page.getByRole("button", { name: "Connect wallet" }).last().click();
  await page.getByText("Varial").waitFor();
  for (const name of [
    "Varial",
    "xBull",
    "LOBSTR",
    "Rabet",
    "MetaMask",
    "HOT",
    "Hana",
  ]) {
    const label = name === "Varial" ? "Varial Formerly Freighter" : name;
    const icon = page
      .getByRole("button", { name: label, exact: true })
      .locator("img");
    await icon.evaluate((img) => img.decode());
    assert.equal(
      await icon.getAttribute("src"),
      "/wallets/" + name.toLowerCase() + ".png",
    );
  }
  await page.keyboard.press("Escape");
  await page.getByText("Receive", { exact: true }).click();
  await page.getByText("Activity", { exact: true }).click();
  await page.getByText("Docs", { exact: true }).click();
  await page.getByText("Build with Fuse").waitFor();
  assert.deepEqual(errors, []);
  console.log("Browser checks passed");
} finally {
  await browser.close();
}
