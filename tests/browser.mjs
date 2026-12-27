import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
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
