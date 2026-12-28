# Fuse • Production plan

## Payment experience

Connect a wallet, enter a recipient, memo if applicable, asset and exact amount. Show **You send** with estimates and hard maximums for each input, **Recipient receives** with an exact amount, network fee cap, expiry and settlement type. Let users exclude assets, protect minimum balances and tighten price limits. Distinguish portfolio value from estimated payable capacity. Show actual debits and ledger evidence after confirmation.

Default to one ordinary payment for checkouts, deposits and unknown integrations. A personal transfer may explicitly opt into several direct path payments in the same atomic transaction. They share a hash but have separate operation IDs. A checkout may ignore or fail to sum them. Never silently change modes.

## Accounts and payment safety

- Support classic Stellar accounts and verified muxed destinations. Preserve the exact destination, muxed ID and memo. Check memo requirements, warn about unknown exchange requirements and reject unsupported contracts, missing accounts, unintended issuer redemption and ambiguous self-payments.
- XLM needs no trustline. For issued assets check authorization and receiving headroom including buying liabilities. If the sender needs an output trustline for single-payment settlement, offer separate permanent setup with explicit consent, then reload and requote.
- If the recipient cannot receive, default to blocking. Offer another asset with approval or let developers offer a separate sponsored setup requiring both signatures. Disclose who reserves XLM and for how long. Never count setup as payment. Defer claimable balances to a future asynchronous flow.
- Payment envelopes allow only Payment and PathPaymentStrictReceive. Reject all trustline changes there. Setup permits only the reviewed issuer, account, positive limit and necessary sponsorship operations. Never generate deletions. Recheck existing state before setup. A stale positive limit can change an existing limit, so prefer wallet-native setup and warn about concurrent edits.

## Routing and verification

1. Read current network settings, ledger freshness, balances, liabilities, signing thresholds, sponsorships, offers and recipient state. Subtract protected amounts, selling liabilities, native reserve and fee budget. Max applies the larger of protect.XLM and xlmBuffer (default 0.01 XLM, zero disables the buffer) through quote, review, build and relay. Use integer units of 10^-7 and exact rational prices.
2. Allow native XLM and issuer-pinned USDC, EURC and PYUSD. Validate code plus issuer against [Circle](https://circle.com/.well-known/stellar.toml) and [Paxos](https://token-metadata.paxos.com/.well-known/stellar.toml). Check intermediaries too. Disable stale, restricted or unreliable assets.
3. Use eligible output holdings first. Allow a one-swap direct fallback when including existing holdings prevents a feasible plan. Estimate capacity with strict-send queries. Compare direct and intermediate strict-receive routes for the remainder. Search feasible allocations by economic cost, user preferences, operation count and reliability. Do not assume independent quotes can consume the same liquidity twice. Model sequential fills or exclude conflicting routes. Reject self-crossing, cycles, stale ledgers, excessive impact and unreasonable prices against independent references.
4. Cap each input with a sendMax rounded down to whole atomic units constrained by the approved budget. Calibrate route-specific slippage using liquidity, volatility and quote age. Never widen silently. Check every intermediate trustline limit. Convert to the sender and pay once, or use explicitly compatible direct routing. No custom contract required.
5. Bind quote to intent, network, ledger, account sequence, fee and short time bounds. Recheck before build. Independently decode unsigned and signed XDR on the client. Check the operation allowlist, order, all accounts, paths, amounts, issuer IDs, memo, time bounds and fees. Verify signer and network and reject mutations before relay.
6. Persist intent and hash before submission. On timeout reconcile by hash and retry only the same signed envelope while valid. Block replacement while inclusion is possible. Distinguish pending, unknown, confirmed, failed and expired. Included failures may still consume fees. No secret keys, signed payloads or unnecessary wallet history in logs.

## Services

TypeScript and pnpm workspace. Vercel serves Next.js from apps/web at fuse.chrismg.dev with the landing page at /, payment app at /app and guide at /docs. Legacy payment links redirect to /app with their original query parameters. Railway production hosts Fastify from apps/api at api.fuse.chrismg.dev with private PostgreSQL for intents, idempotency, developer access and job locks. Build shared packages from the workspace root. One production API replica. Redis is optional and disabled by default. No persistent staging or separate worker. Use disposable CI networks.

OpenAPI v1 covers assets, prices, balances with reserve details, trustline setup and verification, demo previews, capacity, exact and Max quotes, unsigned builds, verification, submission and status by hash. The docs browser test compares the endpoint index against OpenAPI. Clients may submit directly. A server verifier cannot replace independent local checks. Add a thin SDK later.

## Evidence and release checklist

- [x] Prior research verified issuer registries and queried all 12 directed pairs at 20, 100 and 1,000 output units. Quotes are snapshots. Direct PYUSD to EURC was dramatically more expensive than routing via USDC.
- [x] Local Core 30 tests demonstrated atomic conversion, rollback, direct recipient routing and the race that deletes an existing empty trustline. Reject temporary cleanup.
- [x] Offline wallet SDK signing tests and preliminary symbolic arithmetic checks passed in research. Repeat as repository tests.
- [x] Build asset registry, strict amount types, account checks, deterministic routing and reference-price guards. Test depegs, stale providers, tiny amounts and liquidity disappearance.
- [x] Verify sequential execution against Stellar Core. Standard RPC simulateTransaction cannot simulate a classic multi-operation payment.
- [x] Use Z3 for exact settlement, caps, rounding, reserves and intermediate capacity. Model retry safety in TLA+. Connect models to actual planner and XDR tests with property testing and counterexample fixtures.
- [x] Build API, independent verifier and app. Exercise sender setup, sponsored recipient consent, signature rejection, forbidden operations, sequence races and duplicate requests.
- [x] Offer a wallet-free preview on `/app/demo` with editable simulated balances and live routing, isolated from build and relay.
- [x] Test simulated Varial, xBull, Rabet, HOT, Hana and LOBSTR extension approvals through the production browser bundle. Exercise rejection, wrong network, guided wallet-native setup and actual versus estimated debits.
- [x] Verify Hana 5.17.0.0, HOT Wallet 1.0.142, MetaMask 13.61.1.0 (pending requests opened manually), Rabet 1.8.0, Varial 5.55.0 and xBull 1.40.0 offline with disposable signers, both delivery modes and rejection. See the README for reproducible checks.
- [x] Check Varial onboarding and LOBSTR mobile pairing through the published extensions, including access cancellation.
- [ ] Verify interactive approvals in LOBSTR with a paired phone and compare authorized mainnet transfers with ledger receipts. Keep funding addresses, payment test data and results outside the repository.
- [x] Deploy through GitHub main to Vercel and Railway. Configure DNS, TLS, private database connection, migrations, IP limits, redacted request timings, job lock, optional developer key accounting, health check and secondary path lookup. Test restore and prior-image startup on disposable infrastructure.
- [x] Validate provider-managed production backup schedules, isolated production backup recovery and production API rollback.
- [x] Verify delivery of a synthetic availability warning in GitHub Actions. The workflow checks the site and API every two hours. Personal email or mobile delivery depends on the owner’s notification settings. The service runs with one API instance and one database. Secondary Horizon lookup only covers path fallback and corroborating expiry.
- [x] Review signing boundaries, setup permissions, retry safety, dependency audit and deployment context. Document fresh-clone steps in README. No previous independent audit ledger was available for this review.
- [ ] Obtain external review before broad release.

### Implementation evidence

- `tests/ledger.ts` ran both settlement modes and a missing-trustline rollback on disposable Core. It checked permanent and sponsored setup and both required signatures.
- `tests/payment.test.ts` checks randomized amounts, XDR, signed envelopes, account changes, missing routes and rejected price inputs. Z3 checks integer lemmas and a missing-fee counterexample. Each assumption set must also admit a witness. Checks cover reserve units and sponsorship, protected XLM and Max buffer floors, fee bids for one to four operations, three swap credits with buying liabilities, retained holdings and self targets. These checks assume the modeled inputs and guards. They do not prove the TypeScript implementation, route optimality or external prices. TLC explored 162 distinct states for one intent with successful or failed inclusion, delayed observations, lost envelope memory, deferred receipt details, three attempts and replacement only after two indexed post-expiry absence checks. The model assumes truthful indexed ledgers and one immutable envelope. It checks safety only. Database scheduling, provider correctness, timing, failure fees, direct submissions outside the relay and eventual resolution remain outside the proof.
- `tests/api.ts` exercised the live HTTP layer and disposable PostgreSQL with intercepted network responses. Duplicate submits produced one relay call. A timeout reconciled to a confirmed receipt. A separate read-only mainnet test built and verified unsigned XDR.
- Browser smoke checks exercised 1280, 390 and 320 pixel layouts, settings, memo entry, wallet picker and documentation. Production dependency audit reported no known issues after updating overrides.

### Follow-up checks

- Automated payment tests cover partial and alternative routes, conflict-free capacity and calibrated slippage. Ordered endpoints, quarters, equal, weighted and budget-proportional splits form a bounded search. If path discovery omits a direct market, check the matching constant-product pool and recheck the route before build and relay. The planner cannot promise a global optimum. The user ceiling limits the adjustment for reference deviation, recent price movement, route length and ledger age. The adjustment freezes before approval.
- The app offers permanent setup in the connected wallet with issuer and locked reserve, then refreshes and requotes. For a blocked recipient, switching to XLM clears the previous amount. Sponsored setup requires both signatures and a fresh state and reserve check. No setup performs cleanup.
- The relay stores a digest of the signed envelope. Tests stop and reopen the HTTP service and database pool after a lost response, block replacement, race identical retries and exercise expiry. The model abstracts restart as loss of the pending response and treats a single envelope as immutable. A new quote never authorizes a second relay while the first remains unresolved.
- Checked the private repository flag, Docker context allowlist, Git deployment status, database readiness and the API's mainnet unsigned build. The first hosted Core run exposed a readiness race. Waiting for account ingestion fixed it and CI passed on cc37b56.
- A pg_dump archive of the disposable database was restored to a different database. The previous API container passed readiness using that restore. No production data was copied or rolled back.
- The focused source review tightened signature hints, canonical envelope encoding and both required setup signers. Private keys and signed envelopes are excluded from persistent storage. Route logs omit bodies and addresses. No developer credentials were issued.
- Production checks on 7856ef4 confirmed custom domains, private Railway database access with zero TCP proxies, all ten OpenAPI response schemas and the public browser flow. A read-only mainnet quote combined 0.5 USDC with an estimated 4.3462048 XLM capped at 4.3540280 XLM for one 1 USDC payment. The unsigned build and verifier agreed on its hash. No transfer was submitted.
- Hosted Core startup also exposed a timeout while Quickstart was still provisioning its root account. The fixture now pins the image, waits for complete ingestion and checks the original transaction hash before any identical retry. Both payment modes and rollback passed locally after this change.

## Recovery and routing checks

- [x] Distinguish proven funding shortfalls from funding restrictions and observed route blockers. Test price boundaries, missing liquidity, incomplete market data and mixed failures. Z3 checks the upper bound for one leg given the price guard and spendable input. It does not establish route availability or search completeness.

- [x] Check sender room at quote and build, subtract buying liabilities, and enforce recipient capacity in both delivery modes. Test the exact boundary and one atomic unit below it.
- [x] Round the slippage allowance down, enumerate actual operation fees, and try strict receive for the full demand and small residuals. Capacity remains indicative.
- [x] Lease due reconciliation jobs in batches with bounded concurrency and backoff. Persist confirmed inclusion before fetching operation details. Report incomplete receipts explicitly and retry enrichment.
- [x] Keep unresolved hashes per source wallet. Replay only the original in-memory envelope after interrupted delivery. Reload recovers the hash alone. Missing status leaves the affected payment unresolved. Browser fixtures cover interrupted requests, delayed details, wallet changes and recovery after reload.

## Concurrent clients

- [x] Bound concurrent discovery, validation and relay work separately. Share identical discovery reads in flight and cache public liquidity by ledger for 1.5 seconds. Recheck live state on build and relay.
- [x] Combine per-wallet and per-client discovery limits, return retry delays and respect upstream throttling. Keep independent transaction absence checks.
- [x] Exercise cold and varied quotes, a shared IP, simulated payments and optional Redis in isolated tests. See README for activation.
- [x] Bound whole quote admission before taking snapshots and release relay slots before receipt enrichment. Exercise distinct four-asset payments through confirmation with 50 and 100 simulated concurrent users.
- [ ] Establish sustained throughput against a provider with a confirmed quota before advertising a production capacity figure.

## Future consideration — local liquidity index

Defer until real traffic shows that path requests dominate latency, provider quotas or cost. At low usage the current on-demand model avoids continuous ingestion. Revisit using measured Horizon calls per completed payment, quote latency, throttle rates and the cost of keeping six markets current even when idle.

Prototype in shadow mode. Track order book depth and pool reserves by issuer and ledger, detect gaps, resync on reconnect and compare candidate routes with live quotes. Account for rounding, fees, self-crossing and shared liquidity. Fall back to live discovery on stale or incomplete data. Keep fresh build and relay checks and all signed spend limits. Evaluate API memory and CPU, network usage and provider charges before adding services.
