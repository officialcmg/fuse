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

1. Read current network settings, ledger freshness, balances, liabilities, signing thresholds, sponsorships, offers and recipient state. Subtract protected amounts, selling liabilities, native reserve and fee budget. Use integer units of 10^-7 and exact rational prices.
2. Allow native XLM and issuer-pinned USDC, EURC and PYUSD. Validate code plus issuer against [Circle](https://circle.com/.well-known/stellar.toml) and [Paxos](https://token-metadata.paxos.com/.well-known/stellar.toml). Check intermediaries too. Disable stale, restricted or unreliable assets.
3. Use eligible output holdings first. Estimate capacity with strict-send queries. Compare direct and intermediate strict-receive routes for the remainder. Search feasible allocations by economic cost, user preferences, operation count and reliability. Do not assume independent quotes can consume the same liquidity twice. Model sequential fills or exclude conflicting routes. Reject self-crossing, cycles, stale ledgers, excessive impact and unreasonable prices against independent references.
4. Cap each input with an upward-rounded sendMax constrained by the approved budget. Calibrate route-specific slippage using liquidity, volatility and quote age. Never widen silently. Check every intermediate trustline limit. Convert to the sender and pay once, or use explicitly compatible direct routing. No custom contract required.
5. Bind quote to intent, network, ledger, account sequence, fee and short time bounds. Recheck before build. Independently decode unsigned and signed XDR on the client. Check the operation allowlist, order, all accounts, paths, amounts, issuer IDs, memo, time bounds and fees. Verify signer and network and reject mutations before relay.
6. Persist intent and hash before submission. On timeout reconcile by hash and retry only the same signed envelope while valid. Block replacement while inclusion is possible. Distinguish pending, unknown, confirmed, failed and expired. Included failures may still consume fees. No secret keys, signed payloads or unnecessary wallet history in logs.

## Services

TypeScript and pnpm workspace. Vercel serves Next.js from apps/web at fuse.chrismg.dev including /docs. Railway production hosts Fastify from apps/api at api.fuse.chrismg.dev with private PostgreSQL for intents, idempotency, developer access and job locks. Build shared packages from the workspace root. No persistent staging, Redis or separate worker. Use disposable CI networks.

OpenAPI v1 covers assets, balances, capacity, quotes, unsigned builds, optional verification and submission, and status by hash. Clients may submit directly. A server verifier cannot replace independent local checks. Add a thin SDK later.

## Evidence and release checklist

- [x] Prior research verified issuer registries and queried all 12 directed pairs at 20, 100 and 1,000 output units. Quotes are snapshots. Direct PYUSD to EURC was dramatically more expensive than routing via USDC.
- [x] Local Core 30 tests demonstrated atomic conversion, rollback, direct recipient routing and the race that deletes an existing empty trustline. Reject temporary cleanup.
- [x] Offline wallet SDK signing tests and preliminary symbolic arithmetic checks passed in research. Repeat as repository tests.
- [x] Build asset registry, strict amount types, account checks, deterministic routing and reference-price guards. Test depegs, stale providers, tiny amounts and liquidity disappearance.
- [x] Verify sequential execution against Stellar Core. Standard RPC simulateTransaction cannot simulate a classic multi-operation payment.
- [x] Use Z3 for exact settlement, caps, rounding, reserves and intermediate capacity. Model retry safety in TLA+. Connect models to actual planner and XDR tests with property testing and counterexample fixtures.
- [x] Build API, independent verifier and app. Exercise sender setup, sponsored recipient consent, signature rejection, forbidden operations, sequence races and duplicate requests.
- [ ] Test interactive Varial, xBull and LOBSTR approval, network checks and receipt reconstruction. Run authorized mainnet transfers and compare quoted versus actual inputs.
- [ ] Configure production domains, private database, migrations, rate limits, redacted monitoring, redundancy, health checks, backup restoration and rollback. Verify Git deployments and isolation of private files.
- [ ] Complete security review and fresh-clone instructions. Keep source private until owner authorizes publication. Full Orbit requires public source before submission.

### Implementation evidence

- `tests/ledger.ts` ran both settlement modes and a missing-trustline rollback on disposable Core. It checked permanent and sponsored setup and both required signatures.
- `tests/payment.test.ts` checks randomized amounts, XDR, signed envelopes, account changes, missing routes and rejected price inputs. Z3 checks integer lemmas and a missing-fee counterexample. TLC explored 36 states for one intent with an authoritative ledger, up to three relay attempts and replacement after definitive expiry. These are bounded checks and arithmetic proofs, not an end-to-end proof.
- `tests/api.ts` exercised the live HTTP layer and disposable PostgreSQL with intercepted network responses. Duplicate submits produced one relay call. A timeout reconciled to a confirmed receipt. A separate read-only mainnet test built and verified unsigned XDR.
- Browser smoke checks exercised 1280, 390 and 320 pixel layouts, settings, memo entry, wallet picker and documentation. Production dependency audit reported no known issues after updating overrides.
