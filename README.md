# Fuse

**Pay one Stellar address from several balances in a single transaction.**

You owe 20 USDC and only have 8 USDC. The rest of your money is in XLM, EURC and PYUSD. Fuse finds a way to cover the remaining 12 USDC, shows the most you could spend from each balance and asks for one wallet signature.

[Try the interactive demo](https://fuse.chrismg.dev/app/demo) · [Send a payment](https://fuse.chrismg.dev/app) · [Developer docs](https://fuse.chrismg.dev/docs) · [OpenAPI](https://api.fuse.chrismg.dev/openapi.json) · [CI](https://github.com/officialcmg/fuse/actions/workflows/check.yml)

[![Fuse demo showing three swaps plus 8 USDC already held to deliver exactly 20 USDC](.github/assets/demo.png)](https://fuse.chrismg.dev/app/demo)

## Try it in a minute

1. Open the [demo](https://fuse.chrismg.dev/app/demo). Choose **5 USDC**. The simulated wallet can pay from USDC alone.
2. Choose **20 USDC**. Compare each estimated debit with its maximum. The **Contributes** column shows how the inputs add up to the requested amount.
3. Set the EURC balance to zero and select **Preview route**. See whether the other assets can still cover the payment. Use **Reset** to restore the example.

The balances and recipient are simulated. The router uses live Stellar mainnet liquidity, so routes and prices change. The demo never asks for a wallet, creates a signable transaction or sends funds.

## How settlement works

In the default `single` mode, Fuse uses Stellar's native strict-receive path payments to convert the shortfall into the requested asset in the sender's account. One final payment delivers the exact amount to the recipient. Conversions can use Stellar order books and liquidity pools. No custom smart contract or pooled custody is required.

```mermaid
sequenceDiagram
    participant App as App
    participant API as Fuse API
    participant Wallet
    participant Network as Stellar via Horizon
    App->>API: Request exact output
    API->>Network: Read account state and market paths
    API-->>App: Quote, input caps and transaction hash
    App->>API: Build reviewed quote
    API-->>App: Unsigned XDR
    App->>Wallet: Verify and request one signature
    Wallet-->>App: Signed XDR
    App->>API: Verify signature and submit
    API->>Network: Recheck and relay the signed transaction
    Network-->>API: Ledger result and operations
    API-->>App: Receipt with actual debits
```

- **Atomic settlement.** If a swap exceeds its cap, none of the payment operations take effect. An included failed transaction can still consume a network fee and sequence number.
- **Exact asset identities.** Fuse supports XLM and pinned issuers of USDC, EURC and PYUSD. The recipient needs an authorized trustline with enough room for an issued asset. In `single` mode the sender also needs room to receive the converted amount. [Asset requirements](https://fuse.chrismg.dev/docs/assets)
- **Available funds.** Select the Stellar reserve to see the account minimum, trustlines, other entries and sponsorship adjustments. The [balances and prices endpoints](https://fuse.chrismg.dev/docs/assets#balances) power the estimated USD value. This estimate does not guarantee a route.
- **Send to my wallet.** Set a [final balance](https://fuse.chrismg.dev/docs/quotes#self) with the same source and destination in `single` mode. Max includes your existing holdings. Fuse swaps only the difference and skips the final transfer.
- **Max.** Choose a recipient and asset, then select Max to fill the amount. Review payment recalculates Max and shows any change before signing. Edit the amount to fix it instead. Max leaves 0.01 XLM available for future fees by default. Change **Max buffer (XLM)** in funding settings or send `xlmBuffer` as a decimal string. The larger of this and `protect.XLM` applies. Integrators can use [POST /v1/quotes/max](https://fuse.chrismg.dev/docs/quotes#max) without specifying an amount.
- **Delivery options.** Use `single` for invoices and deposits. The optional `direct` mode can credit the recipient in several operations under one transaction hash. Check that the recipient can reconcile them. [Delivery modes](https://fuse.chrismg.dev/docs/quotes#modes)

## Make a read-only API request

```sh
curl -sS https://api.fuse.chrismg.dev/v1/demo \
  -H 'Content-Type: application/json' \
  -d '{
    "balances": {"USDC":"8","XLM":"50","EURC":"4","PYUSD":"4"},
    "receiveAsset":"USDC",
    "receiveAmount":"20"
  }'
```

Read `legs[].estimate` and `legs[].cap` in the input asset, and `legs[].output` in the recipient asset. Amounts are decimal strings. The preview accepts up to six whole digits and seven decimal places, with 24 requests per minute per IP. It returns no payment ID or XDR.

For real payments follow the [integration guide](https://fuse.chrismg.dev/docs/quickstart). A quote can return [HTTP 422 when no safe route is available](https://fuse.chrismg.dev/docs/quotes#no-safe-route). Use the response `code` to distinguish a proven shortfall (`INSUFFICIENT_FUNDS`) from missing paths (`NO_LIQUIDITY_FOUND`) or a mix of constraints (`NO_SAFE_ROUTE` with optional `blockers`). After submission, track the original hash before considering any replacement.

## Explore the code

| Component | Where to start |
| --- | --- |
| Route search and spending limits | [Router](apps/api/router.ts) · [Stellar market data](apps/api/network.ts) |
| Transaction construction and independent verification | [Shared core](packages/core/index.ts) |
| Quote lifecycle, relay and reconciliation | [HTTP API](apps/api/main.ts) · [Traffic limits](apps/api/traffic.ts) |
| Payment interface and wallet adapters | [App](apps/web/app/app/page.tsx) · [Wallets](apps/web/app/wallet.ts) |
| Wallet-free preview | [Demo UI](apps/web/app/app/demo/page.tsx) · [Read-only endpoint](apps/api/demo.ts) |
| Correctness checks | [Tests](tests) · [Arithmetic checks and retry model](verification) · [Verification scope](PLAN.md) |

## Run locally

Use Node 22 or 24, pnpm 10.18.1 and Docker. Run these commands in the repository root. Local development reads public Stellar mainnet data and can relay real signed transactions. Use the demo for read-only previews and the isolated tests below for simulated payments.

```sh
pnpm install --frozen-lockfile
docker run --rm -d --name fuse-db-check -p 127.0.0.1:18574:5432 -e POSTGRES_PASSWORD=fuse-local postgres:17-alpine
export DATABASE_URL=postgres://postgres:fuse-local@127.0.0.1:18574/postgres
export NEXT_PUBLIC_API_URL=http://localhost:8080
pnpm dev
```

The landing page is at http://localhost:3000 and the payment app is at http://localhost:3000/app. The API creates its tables on startup. Production uses a private Railway database reference. Keep credentials out of client variables, logs and commits.

## Verify

```sh
pnpm check && pnpm test && pnpm verify && pnpm build
pnpm exec tsx tests/api.ts
docker run --rm -d --name fuse-core-check -p 127.0.0.1:18573:8000 stellar/quickstart --local
# Wait for Horizon to ingest its first ledger
pnpm exec tsx tests/ledger.ts
docker stop fuse-core-check fuse-db-check
```

`pnpm verify` runs Z3 arithmetic checks, including a deliberate counterexample when fees are omitted. The separate TLA+ retry model covers successful and failed ledger inclusion. See [verification scope](PLAN.md#implementation-evidence) for assumptions and limits.

The HTTP suite requires the disposable database above. It uses test signatures and intercepts every provider call. The Core suite checks the standalone network passphrase and substitutes disposable issuers only in the test process. Run TLC from verification with `java -cp /path/to/tla2tools.jar tlc2.TLC Retry.tla`. For browser checks, install Playwright Chromium or set CHROME to a local executable, then run `SITE=http://localhost:3000 node tests/browser.mjs`.

### Offline wallet extension checks

Use the published builds below. For each wallet set its directory variable to the extracted folder containing `manifest.json`. Install Playwright Chromium with `pnpm exec playwright install chromium` or set `TEST_CHROMIUM` to a Chrome for Testing executable. Run from the project root. These checks use disposable browser profiles, never use your wallet profile and never submit a transaction.

| Extension | Directory variable | Run | What it checks |
| --- | --- | --- | --- |
| [Rabet 1.8.0](https://github.com/rabetofficial/rabet-extension/releases/tag/V1.8.0) | `RABET_DIR` | `node --import tsx tests/rabet.mjs` | Four-asset signatures for both modes and refusal |
| [xBull 1.40.0](https://chromewebstore.google.com/detail/xbull-wallet/omajpeaffjgmlpmhbfdjepdejoemifpe) | `XBULL_DIR` | `node --import tsx tests/xbull.mjs` | Four-asset signatures for both modes and refusal |
| [Varial 5.55.0](https://chromewebstore.google.com/detail/varial-wallet/bcacfldlkkdogcmkkibnjlakofdplcbk) | `VARIAL_DIR` | `node tests/varial.mjs` | Detection and cancelled access by default. Both signing modes and refusal with explicit opt-in |
| [MetaMask 13.61.1.0](https://chromewebstore.google.com/detail/metamask/nkbihfbeogaeaoehlefnkodbefgpgknn) | `METAMASK_DIR` | `node --import tsx tests/metamask.mjs` with opt-in below | Stellar connection, four-asset signatures and refusal |
| [Hana Wallet 5.17.0.0](https://chromewebstore.google.com/detail/hana-wallet/jfdlamikmbghhapbgfoogdffldioobgl) | `HANA_DIR` | `node --import tsx tests/hana.mjs` with opt-in below | Stellar authorization, both modes and refusal |
| [HOT Wallet 1.0.142](https://chromewebstore.google.com/detail/hot-wallet/mpeengabcnhhjjgleiodimegnkpcenbk) | `HOT_DIR` | `node --import tsx tests/hot.mjs` with opt-in below | Four-asset signatures for both modes and refusal |
| [LOBSTR 2.2.0](https://chromewebstore.google.com/detail/lobstr/ldiagbjmlmjiieclmdkagofdjcgodjle) | `LOBSTR_DIR` | `node tests/lobstr.mjs` | Stellar capability, phone pairing prompt and cancellation |

For MetaMask, review its terms first. Only if you agree, run `METAMASK_ACCEPT_TERMS=13.61.1.0 node --import tsx tests/metamask.mjs`. The headless check can open the extension’s pending approval screen manually. Set `HEADFUL=1` to require automatic prompts in a visible browser.

Hana may require opening the extension separately to authorize an account, enable Stellar and review signing requests. Reconnect after enabling Stellar if necessary. The offline test creates a new disposable account and confirms its backup inside that temporary profile. Only if you agree to Hana’s terms and privacy policy and authorize this disposable confirmation, run `HANA_ACCEPT_TERMS=5.17.0.0 HANA_CONFIRM_DISPOSABLE_BACKUP=yes node --import tsx tests/hana.mjs`.

The HOT test creates a disposable wallet and accepts HOT's terms and privacy policy in that profile. Review both first. Only if you agree, run `HOT_ACCEPT_TERMS=1.0.142 node --import tsx tests/hot.mjs`.

For the optional Varial signing check, review the Terms of Use in Varial 5.55.0 first. Only if you agree, run `VARIAL_ACCEPT_TERMS=5.55.0 node --import tsx tests/varial.mjs`. This accepts those terms in a new disposable profile and creates an unfunded wallet. The test intercepts `https://fuse.test/` locally because Varial blocks signing over plain HTTP by default.

Verify published checksums when available. The signing tests generate unfunded accounts and check the transaction hash and signature locally. LOBSTR needs a paired phone for approval. The standard browser suite separately exercises the app with simulated wallet responses.

## Deployment and recovery

Vercel builds apps/web from the GitHub `main` branch. Railway builds the API Dockerfile from the root and checks /health/ready against PostgreSQL. Set DATABASE_URL from the private PostgreSQL service and PORT to 8080. No signing material is required.

If an incident affects settlement, set RELAY_DISABLED=true and redeploy before investigating, preserve pending rows, and reconcile transaction hashes against Horizon before resuming. Roll back to the last healthy deployment in each provider's deployment history. Keep schema changes backward compatible. Restore backups into a separate database first and check pending hashes and unique indexes before switching. Never assume a missing row proves that a payment failed.

## Limits

If Horizon omits a direct market, Fuse can calculate a direct quote from the pinned Stellar constant-product pool. Build and relay recheck the route against fresh data. The router conservatively excludes wallets with open offers from swaps and rejects overlapping markets. It checks ordered limits, equal, quarter and weighted splits, and alternative paths. This bounded search can miss feasible combinations. Capacity is indicative. Price guardrails use Coinbase and Kraken with EUR as a reference for EURC. The router adjusts tolerance using deviation from reference prices, recent in-process price movement, path length and ledger age. User preferences and route-class ceilings always bind. Failed transactions can still cost a network fee. The API stores plans and settlement evidence for about 24 hours and retains unresolved transactions until reconciled. Signed XDR is never persisted. See PLAN.md for release gates.


Run the compiled web application on localhost port 18578 and use `node --import tsx tests/wallets.mjs` with CHROME configured for offline adapter checks. Requests are intercepted and every test key is disposable. Set up optional server integration credentials by storing only the SHA-256 hex digest of a random 32-byte bearer key in developers.key_digest. Disable the row to revoke it. Public endpoints still work anonymously with IP limits.

Stellar Horizon handles account reads and relay. The secondary LOBSTR Horizon provider is used for anonymous path fallback and to corroborate expiry. A provider outage can delay reconciliation. Neither service receives secret keys. The API logs route templates, status and duration. Inspect failed requests and pending age in Railway. The background reconciliation loop takes a PostgreSQL advisory lock. The Docker context includes only API and core sources and package manifests.

### Concurrent traffic

Run `node --import tsx tests/load.mjs` with the disposable PostgreSQL fixture above. This uses synthetic accounts and intercepts external requests. For Redis coverage start a disposable Redis 7 container on 127.0.0.1 port 18586 and set `TEST_REDIS=1`. Use an empty database 14 for each run.

Run `node --import tsx tests/load.mjs --relay` to simulate simultaneous groups of 50 and 100 distinct wallets, destinations and amounts, each using four balances. Reads take 150 ms and submission takes four seconds. Each HTTP step uses the app's 24-second timeout. This exercises queueing and confirmation under synthetic conditions. It does not establish a public provider quota or model real liquidity contention.

One API process admits 50 quote or capacity calculations at a time, with a queue of 100 waiting up to 12 seconds before reading account state. It allows 24 concurrent discovery reads, 20 other reads and 32 relay workflows. Up to 100 additional relay requests can wait nine seconds before fresh validation. Relay slots are released before receipt lookup. Excess work waits in bounded queues. HTTP 429 indicates a client limit and 503 indicates temporary unavailability. Observe Retry-After. Check submission status by hash before retrying. Provider quotas can bind before these concurrency limits. Track request timings, 429 and 503 counts, provider throttling and overdue payments.

To enable shared limits and public market caching on Railway, add Redis in the production project and set the API's REDIS_URL to the private reference `${{Redis.REDIS_URL}}`. Redeploy the API. Verify expiring fuse:rate:* and fuse:market:* keys after a swap quote. Remove the variable and redeploy to revert. Without Redis or during connection failure, counters and cache operate locally. Each process has independent queues, cooldowns and in-flight deduplication. Reassess aggregate upstream capacity before adding replicas. PostgreSQL remains authoritative for payment state.

## License

[MIT](LICENSE)
