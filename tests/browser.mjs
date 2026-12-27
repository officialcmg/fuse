import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.goto(process.env.SITE || "http://localhost:18576", {
    waitUntil: "networkidle",
  });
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
