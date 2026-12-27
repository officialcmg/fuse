# Fuse

Pay a Stellar address from multiple balances in one atomic transaction. The recipient specifies an exact amount. The sender reviews hard maximums and signs locally.

[Website](https://fuse.chrismg.dev) · [App](https://fuse.chrismg.dev/app) · [Developer guide](https://fuse.chrismg.dev/docs) · [OpenAPI](https://api.fuse.chrismg.dev/openapi.json) · [Release checklist](PLAN.md)

## Try a quote without a wallet

Open [Try demo](https://fuse.chrismg.dev/app/demo) from the Send screen. Compare 5 USDC with 20 USDC, then edit any balance or change the recipient asset. The demo uses the production router and live Stellar market data. Rates and route availability change.

`POST /v1/demo` accepts simulated spendable balances after reserves. Both simulated accounts have all assets enabled. It returns an indicative breakdown with no payment ID, XDR or submission step. The demo accepts up to six digits before the decimal point and seven after it, with 24 requests per minute per IP.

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

Vercel builds apps/web from private GitHub main. Railway builds the API Dockerfile from the root and checks /health/ready against PostgreSQL. Set DATABASE_URL from the private PostgreSQL service and PORT to 8080. No signing material is required.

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
