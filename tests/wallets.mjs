// Real browser adapters with synthetic extension responses and no external network access.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { build, hex, verify, actualDebits } from "@fuse/core";
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  for (const scenario of [
    "self",
    "Varial",
    "LOBSTR",
    "xBull",
    "Hana",
    "Hana-reject",
    "Hana-switched",
    "HOT",
    "HOT-reject",
    "HOT-switched",
    "HOT-mismatch",
    "Rabet",
    "Rabet-reject",
    "Rabet-switched",
    "reject",
    "wrong",
    "setup",
    "before",
    "after",
    "lost",
    "partial",
  ]) {
    const walletName = scenario.split("-")[0];
    const name = ["HOT", "Hana", "Rabet", "xBull", "LOBSTR"].includes(
      walletName,
    )
      ? walletName
      : "Varial";
    const page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(5000);
    const key = Keypair.random(),
      source = key.publicKey(),
      destination = Keypair.random().publicKey();
    let maxCalls = 0,
      approvals = 0,
      builds = 0,
      reads = 0,
      plan,
      xdr,
      hash,
      submissions = 0,
      envelope,
      confirmed,
      missing = true;
    const other = Keypair.random().publicKey();
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.origin === "http://localhost:18578") return route.continue();
      if (url.hostname !== "api.fuse.chrismg.dev") return route.abort();
      let json = {};
      switch (url.pathname.split("/")[2]) {
        case "prices":
          json = { usd: { USDC: "1", XLM: "0.125" } };
          break;
        case "balances":
          reads++;
          json = {
            baseReserve: "0.5000000",
            reserve: {
              total: "1.5000000",
              account: "1.0000000",
              trustlines: ["USDC"],
              other: "0",
              sponsoring: "0",
              sponsored: "0",
              sellingLiabilities: "0",
            },
            balances: ["USDC", "XLM"].map((coin) => ({
              coin,
              available: "50",
              balance: coin === "XLM" ? "51.5000000" : "50.0000000",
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
          if (url.pathname === "/v1/quotes/max") {
            const expected = scenario === "self" ? "0.05" : "0.01";
            assert.equal(plan.intent.xlmBuffer, expected);
            plan.intent.protect.XLM = expected;
            delete plan.intent.xlmBuffer;
          } else {
            assert(!("xlmBuffer" in plan.intent));
            assert(!plan.intent.protect.XLM);
          }
          if (scenario === "Varial") {
            if (maxCalls++ === 0) {
              assert.equal(url.pathname, "/v1/quotes/max");
              assert(!("receiveAmount" in plan.intent));
              plan.intent.receiveAmount = "20";
            } else {
              assert.equal(url.pathname, "/v1/quotes");
              assert.equal(plan.intent.receiveAmount, "20.00");
            }
          }
          if (scenario === "self") {
            assert.equal(url.pathname, "/v1/quotes/max");
            assert(!("receiveAmount" in plan.intent));
            plan.startingBalance = "50.0000000";
            plan.legs[1].output = ["13", "12.5", "12"][maxCalls++];
            plan.intent.receiveAmount = ["63", "62.5", "62"][maxCalls - 1];
            assert.equal(plan.intent.destination, source);
            assert.equal(plan.intent.mode, "single");
            assert.deepEqual(plan.intent.exclude, []);
            plan.legs.shift();
            plan.fee = "1000";
          }
          const t = build(plan);
          xdr = t.toXDR();
          hash = hex(t.hash());
          json = { id: "fixture", hash, plan };
          break;
        }
        case "build":
          if (scenario === "self" && ++builds === 1)
            return route.fulfill({
              status: 422,
              json: { code: "ROUTE_CHANGED", error: "Route changed." },
              headers: { "access-control-allow-origin": "*" },
            });
          json = { xdr, hash };
          break;
        case "status":
          assert.equal(url.pathname.split("/").pop(), hash);
          if (scenario === "lost" && missing)
            return route.fulfill({
              status: 404,
              json: { error: "missing" },
              headers: { "access-control-allow-origin": "*" },
            });
          json =
            scenario === "before" && submissions === 1
              ? { hash, status: "built" }
              : confirmed;
          break;
        case "submit":
          verify(request.postDataJSON().xdr, plan, plan.intent, true);
          submissions++;
          if (envelope) {
            assert.equal(request.postDataJSON().xdr, envelope);
            assert.equal(request.postDataJSON().retry, true);
          }
          envelope = request.postDataJSON().xdr;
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
          if (scenario === "self") operations.pop();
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
          confirmed = json;
          if (
            ["before", "after", "lost"].includes(scenario) &&
            submissions === 1
          )
            return route.abort();
          if (scenario === "partial")
            json = {
              ...json,
              receipt: {
                ledger: 17,
                fee: "200",
                operations: [],
                error: "Receipt deferred.",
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
      approvals++;
      assert.equal(raw, xdr);
      if (scenario === "reject" || scenario.endsWith("-reject")) return "";
      const t = verify(raw, plan, plan.intent);
      t.sign(
        ["HOT-switched", "Hana-switched"].includes(scenario)
          ? Keypair.random()
          : key,
      );
      return t.toXDR();
    });
    await page.addInitScript(
      ({ source, networkPassphrase, scenario, other }) => {
        let connections = 0;
        window.hanaWallet = {
          stellar: {
            getPublicKey: async () => source,
            signTransaction: async (args) => {
              if (
                args.accountToSign !== source ||
                args.networkPassphrase !== networkPassphrase
              )
                throw new Error("Unexpected Hana request");
              return window.approveFixture(args.xdr);
            },
          },
        };
        window.hotExtension = {
          async request(method, args) {
            if (method === "stellar:getAddress") {
              if (++connections > 1)
                throw new Error("Duplicate connection request");
              return { address: source };
            }
            if (
              method !== "stellar:signTransaction" ||
              args.accountToSign !== source
            )
              throw new Error("Unexpected HOT request");
            return {
              signedTxXdr: await window.approveFixture(args.xdr),
              signerAddress: scenario === "HOT-mismatch" ? other : source,
            };
          },
        };
        window.rabet = {
          connect: async () => ({
            publicKey:
              ++connections > 1 && scenario === "Rabet-switched"
                ? other
                : source,
          }),
          sign: async (raw, network) => {
            if (network !== "mainnet") throw new Error("Unexpected network");
            return { xdr: await window.approveFixture(raw) };
          },
        };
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
              publicKey: window.fixtureAddress || source,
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
        scenario,
        other,
        networkPassphrase:
          scenario === "wrong" ? Networks.TESTNET : Networks.PUBLIC,
      },
    );

    page.on("pageerror", (e) => console.log(e.message));
    try {
      await page.goto("http://localhost:18578/app", {
        waitUntil: "networkidle",
      });
      await page.getByLabel("Recipient address").fill(destination);
      await page.getByText("Connect wallet", { exact: true }).last().click();
      await page.getByText(name, { exact: true }).click();
      if (scenario === "wrong") {
        await page
          .getByRole("alert")
          .filter({ hasText: "Connect Varial on Stellar mainnet." })
          .waitFor();
        assert.equal(submissions, 0);
        await page.close();
        console.log("wrong network rejected");
        continue;
      }
      async function checkReserve() {
        await page.getByText("Available (≈$56.25)").waitFor();
        await page
          .getByRole("button", { name: "1.50 XLM reserved by Stellar" })
          .click();
        await page.getByText("USDC trustline", { exact: true }).waitFor();
        await page.getByText("51.50 XLM", { exact: true }).waitFor();
        await page.getByText("50.00 XLM", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Close", exact: true }).click();
      }
      if (scenario === "Varial") {
        await checkReserve();
        await page.getByRole("button", { name: "Max", exact: true }).click();
        await page.getByText("Max updates at review").waitFor();
        await page.locator("#payment-amount").fill("20.00");
        await page
          .getByText("Max updates at review")
          .waitFor({ state: "hidden" });
      }
      if (scenario === "self") {
        await page.getByText("Send to my wallet").waitFor();
        await page.reload({ waitUntil: "networkidle" });
        await page.getByText("Send to my wallet").click();
        await page.getByText(/You already have 50 USDC/).waitFor();
        await checkReserve();
        await page.getByLabel("Receive asset").selectOption("XLM");
        await page.getByText(/You already have 51.5 XLM/).waitFor();
        await page.getByText("Available (≈$56.25)").waitFor();
        await page.getByLabel("Receive asset").selectOption("USDC");
        await page.getByText("Edit funding").click();
        const buffer = page.getByLabel("Max buffer (XLM)");
        assert.equal(await buffer.inputValue(), "0.01");
        await buffer.fill("-1");
        assert(await page.getByText("Done", { exact: true }).isDisabled());
        await buffer.fill("0.05");
        await page.getByText("Done", { exact: true }).click();
        await page.getByText("Final balance", { exact: true }).waitFor();
        assert.equal(await page.locator(".tokens .token").count(), 2);
        assert.equal(await page.getByText("Estimate capacity").count(), 0);
        assert.equal(
          await page.getByLabel("Recipient address").inputValue(),
          source,
        );
        const amount = page.getByLabel("Amount", { exact: true });
        await amount.fill("7.8061231");
        for (const width of [320, 390, 1280]) {
          await page.setViewportSize({ width, height: 820 });
          await amount.blur();
          assert(
            await amount.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
            "Maximum clipped at " + width,
          );
          assert(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            "Page overflow at " + width,
          );
          assert(
            await page.evaluate(
              () =>
                document
                  .querySelector(".wallet-shortcut")
                  .getBoundingClientRect().top -
                  document
                    .querySelector("#recipient")
                    .closest(".field")
                    .getBoundingClientRect().bottom >=
                12,
            ),
            "Missing shortcut spacing",
          );
        }
        await amount.fill("");
        await page.getByRole("button", { name: "Max", exact: true }).click();
        await page.getByText("Max updates at review").waitFor();
        assert.equal(await page.locator("#payment-amount").inputValue(), "63");
        assert.equal(await page.locator("dialog[open]").count(), 0);
        assert.equal(approvals, 0);
        await page.getByText("Review payment", { exact: true }).click();
        await page.getByText(/At least 0.05 XLM stays available/).waitFor();
        await page.getByText(/Max changed from 63 to 62.5 USDC/).waitFor();
        await page.getByText("Sign and send").click();
        await page.getByText(/Max changed from 62.5 to 62 USDC/).waitFor();
        assert.equal(await page.locator("#payment-amount").inputValue(), "62");
        assert.equal(approvals, 0);
        assert.equal(submissions, 0);
      } else await page.getByText("Review payment", { exact: true }).click();
      if (scenario === "self")
        await page.getByText(/Added by swaps · 12 USDC/).waitFor();
      if (scenario === "setup")
        await page.getByText("Refresh and requote").click();
      await page.getByText("Sign and send").click();
      if (
        [
          "reject",
          "Rabet-reject",
          "Rabet-switched",
          "Hana-reject",
          "Hana-switched",
          "HOT-reject",
          "HOT-switched",
          "HOT-mismatch",
        ].includes(scenario)
      ) {
        const message = ["HOT-switched", "Hana-switched"].includes(scenario)
          ? "Wrong signing key or network."
          : scenario === "Rabet-switched" || scenario === "HOT-mismatch"
            ? "Reconnect your wallet."
            : "Signature declined.";
        await page.getByRole("alert").filter({ hasText: message }).waitFor();
        assert.equal(submissions, 0);
        await page.close();
        console.log(scenario, "stopped before relay");
        continue;
      }
      if (scenario === "lost") {
        await page.getByText(/Fuse has no record/).waitFor({ timeout: 12000 });
        assert.equal(
          await page.evaluate(
            (x) => JSON.stringify(localStorage).includes(x),
            envelope,
          ),
          false,
        );
        await page.reload({ waitUntil: "networkidle" });
        const reconnect = async () => {
          await page
            .getByText("Connect wallet", { exact: true })
            .last()
            .click();
          await page.getByText(name, { exact: true }).click();
        };
        await page.getByText("View pending payment").click();
        await page.getByText(/Fuse has no record/).waitFor();
        await page.getByLabel("Close", { exact: true }).click();
        await page
          .locator("header button")
          .filter({ hasText: source.slice(0, 6) })
          .click();
        await page.getByText("Disconnect", { exact: true }).click();
        await page.reload({ waitUntil: "networkidle" });
        assert.equal(
          await page.evaluate(() =>
            sessionStorage.getItem("fuse.mainnet.wallet"),
          ),
          null,
        );
        await page.evaluate((address) => {
          window.fixtureAddress = address;
        }, other);
        await reconnect();
        await page.getByText("Review payment", { exact: true }).waitFor();
        assert.equal(submissions, 1);
        missing = false;
        await page.reload({ waitUntil: "networkidle" });
        await page
          .locator("header button")
          .filter({ hasText: other.slice(0, 6) })
          .waitFor();
        await page.getByText("Review payment", { exact: true }).waitFor();
        assert.equal(submissions, 1);
        await page.close();
        console.log(
          "Reload, missing status, wallet switch and restoration passed",
        );
        continue;
      }
      if (scenario === "partial") {
        await page.getByText(/Settlement confirmed/).waitFor();
        await page.getByText("Check again", { exact: true }).click();
      }
      await page.getByText(/Spent 40.01 XLM/).waitFor({ timeout: 25000 });
      if (scenario === "self")
        assert.equal(await page.getByText(/Spent [0-9.]+ USDC/).count(), 0);
      else await page.getByText(/Spent 8 USDC/).waitFor();
      await page.getByText("confirmed", { exact: true }).waitFor();
      assert.equal(submissions, scenario === "before" ? 2 : 1);
      console.log(scenario, "simulated approval passed");
    } catch (e) {
      console.error((await page.locator("body").innerText()).slice(-300));
      throw e;
    }
    await page.close();
  }
} finally {
  await browser.close();
}
