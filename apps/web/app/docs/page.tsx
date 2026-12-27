import { Logo } from "../ui";
import { coins, issuers } from "@fuse/core";
export default function Docs() {
  return (
    <>
      <header>
        <Logo />
        <a href="/app">Send payment ↗</a>
      </header>
      <article>
        <h1>Build with Fuse</h1>
        <p>
          Combine several Stellar balances into an exact payment. Fuse returns
          an unsigned transaction. Your wallet signs on the public network.{" "}
          <a href="https://api.fuse.chrismg.dev/openapi.json">
            OpenAPI specification ↗
          </a>
        </p>
        <h2>Request a quote</h2>
        <pre>{`const base = 'https://api.fuse.chrismg.dev/v1'
async function post(path, body) {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify(body)
  })
  const json = await r.json()
  if (!r.ok) throw Error(json.error)
  return json
}
const intent = {
  source, destination,
  receiveAsset: 'USDC', receiveAmount: '20',
  mode: 'single', memo: '', memoType: 'text',
  exclude: [], protect: { XLM: '2' },
  maxSlippageBps: 50
}
const {id, hash, plan} = await post('/quotes', intent)
const {xdr} = await post('/build', {id})`}</pre>
        <p>
          Use a classic single-key source and a G or M destination. Amounts are
          strings with up to seven decimal places. Supply a text memo up to 28
          bytes or an unsigned decimal ID. Check exchange requirements
          separately. A quote lasts 75 seconds. The estimated capacity from POST
          /capacity accepts the same intent. It returns portfolioUSD before user
          exclusions and indicative output using disjoint markets. Always get a
          firm plan.
        </p>
        <h2>Verify before signing</h2>
        <p>
          Compare the plan to your original intent. Display each leg’s estimate
          and maximum, exact destination amount, expiry and fee in stroops.
          Decode the unsigned and signed XDR locally. Check the network, source,
          sequence, destination, memo, allowed paths, issuers, time bounds,
          amounts and signature. Reject extra operations. Never send private
          keys.
        </p>
        <p>
          Single mode uses strict-receive conversions back to the payer followed
          by one payment. Direct mode can produce several recipient operations
          in one transaction. Use it only if the recipient can reconcile every
          operation.
        </p>
        <h2>Submit and reconcile</h2>
        <pre>{`// After local checks and wallet approval
await post('/verify', {id, xdr: signedXdr, signed: true})
await post('/submit', {id, xdr: signedXdr})
const receipt = await fetch(base + '/status/' + hash)
  .then(r => r.json())`}</pre>
        <p>
          Save the hash before submission. Poll every five seconds until
          confirmed, failed or expired. Pending and unknown require
          reconciliation. Never create a replacement while the first payment
          could settle. Included failures may consume fees. You can also submit
          directly through Stellar. Check the ledger explorer after API records
          expire in 24 hours. A missing record cannot prove non-inclusion. A
          confirmed receipt with an error means settlement succeeded and details
          are still unavailable. Poll for details without resubmitting. If
          submission was interrupted and status is built or unknown, retry only
          the identical signed XDR with retry set to true. The relay rechecks
          the hash and permits at most three attempts with ten seconds between
          them while valid. The web app holds that envelope only in memory.
        </p>
        <p>
          Anonymous clients have 240 requests per minute per IP. Quotes and
          capacity share 60 of those requests, with up to 12 per source wallet.
          A verified X-API-Key has its own budget of 600 requests per minute,
          including 120 for quotes and capacity and the same wallet limit. Keep
          keys on your server. Respect Retry-After on 429 and 503 responses. If
          submission is uncertain, check the original hash before retrying.
        </p>
        <h2>Accounts and reserves</h2>
        <p>
          GET /balances/&#123;source&#125; returns spendable balances before
          network fees. To enable an issued asset, add its permanent trustline
          in the wallet, then reload and requote. Confirm the issuer below. A
          trustline locks a base reserve until removed.
        </p>
        <p>
          POST /setup accepts payer, owner and coin. When the payer differs from
          the owner, both sign. The payer reserves XLM until sponsorship ends.
          Review the reserve and maximum trust limit, recheck that the line is
          absent and avoid concurrent edits. POST /setup/verify with intent,
          details, reserve and signed xdr immediately before submitting. Submit
          setup separately through Stellar. It never sends the payment.
        </p>
        {coins.map((c) => (
          <pre key={c}>
            {c} · {issuers[c] || "native"}
          </pre>
        ))}
      </article>
    </>
  );
}
