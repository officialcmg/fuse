// Real browser adapters with synthetic extension responses and no external network access.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { build, hex, verify, actualDebits } from "@fuse/core";
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  for (const scenario of [
    "Varial",
    "LOBSTR",
    "xBull",
    "reject",
    "wrong",
    "setup",
  ]) {
    const name = ["reject", "wrong", "setup"].includes(scenario)
      ? "Varial"
      : scenario;
    const page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(5000);
    const key = Keypair.random(),
      source = key.publicKey(),
      destination = Keypair.random().publicKey();
    let reads = 0,
      plan,
      xdr,
      hash,
      submissions = 0;
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.origin === "http://localhost:18578") return route.continue();
      if (url.hostname !== "api.fuse.chrismg.dev") return route.abort();
      let json = {};
      switch (url.pathname.split("/")[2]) {
        case "balances":
          reads++;
          json = {
            baseReserve: "0.5000000",
            balances: ["USDC", "XLM"].map((coin) => ({
              coin,
              available: "50",
              enabled: scenario !== "setup" || reads > 1 || coin === "XLM",
            })),
          };
          break;
        case "quotes": {
          const now = Math.floor(Date.now() / 1000);
          plan = {
            intent: request.postDataJSON(),
            legs: [
              {
                coin: "USDC",
                estimate: "8",
                cap: "8",
                output: "8",
                path: [],
                bps: 0,
              },
              {
                coin: "XLM",
                estimate: "40",
                cap: "40.3",
                output: "12",
                path: [],
                bps: 75,
              },
            ],
            fee: "2000",
            sequence: "5",
            expires: now + 75,
            quoted: now,
            ledger: 1,
          };
          const t = build(plan);
          xdr = t.toXDR();
          hash = hex(t.hash());
          json = { id: "fixture", hash, plan };
          break;
        }
        case "build":
          json = { xdr, hash };
          break;
        case "submit":
          verify(request.postDataJSON().xdr, plan, plan.intent, true);
          submissions++;
          const operations = [
            {
              id: "1",
              destination: source,
              asset: "XLM",
              debit: "40.01",
              credit: "12",
              output: "USDC",
            },
            {
              id: "2",
              destination,
              asset: "USDC",
              debit: "20",
              credit: "20",
              output: "USDC",
            },
          ];
          json = {
            status: "confirmed",
            hash,
            receipt: {
              ledger: 17,
              fee: "200",
              operations,
              debits: actualDebits(plan, operations),
            },
          };
          break;
        default:
          return route.abort();
      }
      await route.fulfill({
        json,
        headers: { "access-control-allow-origin": "*" },
      });
    });
    await page.exposeFunction("approveFixture", (raw) => {
      assert.equal(raw, xdr);
      if (scenario === "reject") return "";
      const t = verify(raw, plan, plan.intent);
      t.sign(key);
      return t.toXDR();
    });
    await page.addInitScript(
      ({ source, networkPassphrase }) => {
        window.xBullSDK = {
          getAddress: async () => ({ address: source }),
          signTransaction: async ({ xdr }) => ({
            signedTxXdr: await window.approveFixture(xdr),
          }),
        };
        window.addEventListener("message", async ({ data: m }) => {
          if (
            ![
              "LOBSTR_EXTERNAL_MSG_REQUEST",
              "FREIGHTER_EXTERNAL_MSG_REQUEST",
            ].includes(m?.source)
          )
            return;
          const requested = m.dataToSign || m.transactionXdr;
          const signed = requested
            ? await window.approveFixture(requested)
            : "";
          window.postMessage(
            {
              source: m.source.replace("REQUEST", "RESPONSE"),
              messagedId: m.messageId,
              publicKey: source,
              networkDetails: { networkPassphrase },
              signerAddress: source,
              signedTransaction: signed,
              signedData: signed,
              walletRef: "fixture",
            },
            location.origin,
          );
        });
      },
      {
        source,
        networkPassphrase:
          scenario === "wrong" ? Networks.TESTNET : Networks.PUBLIC,
      },
    );

    page.on("pageerror", (e) => console.log(e.message));
    try {
      await page.goto("http://localhost:18578", { waitUntil: "networkidle" });
      await page.getByLabel("Recipient address").fill(destination);
      await page.getByText("Connect wallet", { exact: true }).last().click();
      await page.getByText(name, { exact: true }).click();
      if (scenario === "wrong") {
        await page.getByRole("alert").waitFor();
        assert.equal(submissions, 0);
        await page.close();
        console.log("wrong network rejected");
        continue;
      }
      await page.getByText("Review payment", { exact: true }).click();
      if (scenario === "setup")
        await page.getByText("Refresh and requote").click();
      await page.getByText("Sign and send").click();
      if (scenario === "reject") {
        await page.getByRole("alert").waitFor();
        assert.equal(submissions, 0);
        await page.close();
        console.log("declined signature stopped");
        continue;
      }
      await page.getByText(/Spent 40.01 XLM/).waitFor();
      await page.getByText(/Spent 8 USDC/).waitFor();
      await page.getByText("confirmed", { exact: true }).waitFor();
      assert.equal(submissions, 1);
      console.log(name, "simulated approval passed");
    } catch (e) {
      console.error((await page.locator("body").innerText()).slice(-300));
      throw e;
    }
    await page.close();
  }
} finally {
  await browser.close();
}
