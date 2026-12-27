# Fuse

Pay a Stellar address from multiple balances in one atomic transaction. The recipient specifies an exact amount. The sender reviews hard maximums and signs locally.

[App](https://fuse.chrismg.dev) · [Developer guide](https://fuse.chrismg.dev/docs) · [OpenAPI](https://api.fuse.chrismg.dev/openapi.json) · [Release checklist](PLAN.md)

## Run locally

Use Node 22 or 24, pnpm 10.18.1 and Docker. Run these commands in the repository root. Local development reads public Stellar mainnet data and can relay real signed transactions. Use only the isolated tests below for simulated payments.

```sh
pnpm install --frozen-lockfile
docker run --rm -d --name fuse-db-check -p 127.0.0.1:18574:5432 -e POSTGRES_PASSWORD=fuse-local postgres:17-alpine
export DATABASE_URL=postgres://postgres:fuse-local@127.0.0.1:18574/postgres
export NEXT_PUBLIC_API_URL=http://localhost:8080
pnpm dev
```

The app listens on port 3000. The API creates its tables on startup. Production uses a private Railway database reference. Keep credentials out of client variables, logs and commits.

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

## Deployment and recovery

Vercel builds apps/web from private GitHub main. Railway builds the API Dockerfile from the root and checks /health/ready against PostgreSQL. Set DATABASE_URL from the private PostgreSQL service and PORT to 8080. No signing material is required.

If an incident affects settlement, disable relay before investigating, preserve pending rows, and reconcile transaction hashes against Horizon before resuming. Roll back to the last healthy deployment in each provider's deployment history. Keep schema changes backward compatible. Restore backups into a separate database first and check pending hashes and unique indexes before switching. Never assume a missing row proves that a payment failed.

## Limits

The initial router conservatively excludes wallets with open offers from swaps and rejects overlapping markets. It searches ordered allocations and can miss feasible combinations. Capacity is indicative. Price guardrails use Coinbase and Kraken with EUR as a reference for EURC. Quotes use fixed route-class ceilings, limited by user preference. Failed transactions can still cost a network fee. The API stores plans and settlement evidence for about 24 hours and retains unresolved transactions until reconciled. Signed XDR is never persisted. See PLAN.md for release gates.
