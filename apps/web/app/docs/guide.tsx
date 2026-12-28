import type { ReactNode } from "react";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import { ArrowRight, Info, TriangleAlert } from "lucide-react";
import { coins, issuers } from "@fuse/core";
import { Token, Mark } from "../ui";
import { CopyButton, Examples, Frame } from "./controls";
import s from "./docs.module.css";

hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("curl", bash);
const base = "https://api.fuse.chrismg.dev/v1";
function Code({
  js,
  curl,
  data,
}: {
  js?: string;
  curl?: string;
  data?: unknown;
}) {
  const items = Object.entries({
    JavaScript: js,
    cURL: curl,
    JSON: JSON.stringify(data, null, 2),
  }).flatMap(([label, code]) => {
    if (!code) return [];
    // Only static examples authored here reach the build-time highlighter.
    return [
      {
        label,
        code,
        html: (
          <code
            dangerouslySetInnerHTML={{
              __html: hljs.highlight(code, { language: label.toLowerCase() })
                .value,
            }}
          />
        ),
      },
    ];
  });
  return <Examples items={items} />;
}
function Note({
  children,
  warn = false,
}: {
  children: ReactNode;
  warn?: boolean;
}) {
  const Icon = warn ? TriangleAlert : Info;
  return (
    <div className={warn ? s.warning : s.note}>
      <Icon size={19} />
      <div>{children}</div>
    </div>
  );
}
function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className={s.table}>
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((value, j) => (
                <td key={j}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function RouteName({ value }: { value: string }) {
  const [method, path] = value.split(" ");
  return (
    <span className={s.route}>
      <b data-method={method}>{method}</b>
      <code>{path}</code>
    </span>
  );
}
const start = `const base = "${base}";

async function api(path, body) {
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(24_000)
  });
  const result = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(result.error), {
      status: response.status,
      retryAfter: response.headers.get("Retry-After")
    });
  }
  return result;
}`;
const intent = `const intent = {
  source: "REPLACE_WITH_SENDER_G_ADDRESS",
  destination: "REPLACE_WITH_RECIPIENT_G_OR_M_ADDRESS",
  receiveAsset: "USDC",
  receiveAmount: "20",
  mode: "single",
  protect: { XLM: "2" },
  maxSlippageBps: 50
};

const { id, hash, plan } = await api("/quotes", intent);
console.table(plan.legs);
console.log("Expires", new Date(plan.expires * 1000));`;
const endpoints = [
  ["GET /prices", "Read indicative USD prices.", "assets#balances"],
  ["GET /assets", "List supported assets and issuers.", "assets#issuers"],
  [
    "GET /balances/{source}",
    "Read balances and receiving room.",
    "assets#balances",
  ],
  ["POST /demo", "Preview a route with simulated balances.", "api#demo"],
  ["POST /quotes/max", "Find the largest verified payment.", "quotes#max"],
  ["POST /capacity", "Estimate payable output.", "quotes#capacity"],
  ["POST /quotes", "Get a payment plan and hash.", "quotes#intent"],
  ["POST /build", "Build unsigned XDR.", "signing#build"],
  ["POST /verify", "Check an unsigned or signed envelope.", "signing#verify"],
  ["POST /submit", "Relay a signed payment.", "submission#submit"],
  ["GET /status/{hash}", "Look up settlement and debits.", "submission#status"],
  ["POST /setup", "Prepare a permanent trustline.", "assets#setup"],
  ["POST /setup/verify", "Verify the signed setup.", "assets#setup"],
];
function Diagram() {
  return (
    <figure
      className={s.flow}
      aria-label="Three balances fund one 20 USDC payment"
    >
      <div>
        {(["USDC", "XLM", "EURC"] as const).map((c) => (
          <div key={c}>
            <Token coin={c} />
            {c}
          </div>
        ))}
      </div>
      <div className={s.paths}>
        <svg
          viewBox="0 0 260 130"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {[16, 65, 114].map((y, i) => (
            <path
              key={y}
              d={`M0 ${y} C80 ${y} 58 65 130 65 H260`}
              fill="none"
              stroke={["#588cec", "#8f76ed", "#6554e9"][i]}
              strokeWidth="2"
            />
          ))}
        </svg>
        <span>
          <Mark />
        </span>
      </div>
      <div>
        <Token coin="USDC" />
        <strong>20 USDC</strong>
      </div>
    </figure>
  );
}
const block = (id: string, title: string, content: ReactNode) => ({
  id,
  title,
  content,
});
const guides = [
  {
    slug: "",
    group: "Get started",
    name: "Overview",
    title: "Build with Fuse",
    words: "mainnet introduction REST API public network base URL keys",
    lead: "Let people pay from several Stellar balances in one transaction. The recipient gets the exact amount they asked for.",
    sections: [
      block(
        "how-it-works",
        "How it works",
        <>
          <p>
            Imagine a customer owes 20 USDC but only holds 8 USDC. Fuse can use
            their XLM and EURC to cover the remaining 12 USDC. Their wallet
            signs once.
          </p>
          <Diagram />
          <ol>
            <li>
              <b>Quote.</b> Your app sends the two addresses, the output asset
              and the amount. Fuse returns a plan with a maximum spend for each
              asset.
            </li>
            <li>
              <b>Review and sign.</b> Show the costs, check the transaction
              locally and ask the sender’s wallet to sign.
            </li>
            <li>
              <b>Settle.</b> Submit the signed transaction and track its hash.
              The conversions and payment succeed together or roll back
              together. An included failure can still cost a network fee.
            </li>
          </ol>
          <a className={s.cta} href="/docs/quickstart">
            Build your first quote <ArrowRight size={17} />
          </a>
        </>,
      ),
      block(
        "base-url",
        "Base URL",
        <>
          <div className={s.url}>
            <code>{base}</code>
            <CopyButton value={base} label="base URL" />
          </div>
          <p>
            Public requests work without a key. Send JSON over HTTPS. Paths in
            this guide are relative to the base URL.
          </p>
          <Note warn>
            <b>Stellar mainnet.</b> Quotes and unsigned builds move no funds.
            Submitting a signed payment can spend real assets.
          </Note>
        </>,
      ),
      block(
        "try",
        "Try a read-only request",
        <>
          <p>
            List supported assets without connecting a wallet. Run the
            JavaScript in a modern browser console or use cURL in a terminal.
          </p>
          <Code
            js={`const response = await fetch("${base}/assets");
if (!response.ok) throw new Error("Could not load assets");
const { network, issuers } = await response.json();
console.table(issuers);`}
            curl={`curl -fsS '${base}/assets'`}
          />
          <details>
            <summary>Expected response</summary>
            <Code data={{ network: "public", issuers }} />
          </details>
          <p>
            Ready to integrate? Browse the{" "}
            <a href="/docs/api">endpoint reference</a> or download the{" "}
            <a href="https://api.fuse.chrismg.dev/openapi.json">
              OpenAPI specification
            </a>
            .
          </p>
        </>,
      ),
    ],
  },
  {
    slug: "quickstart",
    group: "Get started",
    name: "Quickstart",
    title: "Build your first quote",
    words: "JavaScript helper request example USDC integration demo",
    lead: "Use JavaScript to prepare an unsigned 20 USDC payment. You won’t need a wallet connection or spend any funds.",
    sections: [
      block(
        "prepare",
        "Prepare two addresses",
        <>
          <p>
            Use two different funded Stellar accounts. The sender needs
            spendable balances and XLM for fees. For this example both accounts
            need an authorized USDC trustline with enough receiving room. Use
            public addresses only.
          </p>
          <Note>
            Run the following snippets in order in one JavaScript module or a
            browser console with top-level await. Use a personal recipient for
            this example. Exchange deposits can require a memo.
          </Note>
        </>,
      ),
      block(
        "client",
        "Create the API helper",
        <>
          <p>
            The other guides reuse this function. It sends a GET when the body
            is omitted and a POST otherwise. It never retries a request
            automatically.
          </p>
          <Code js={start} />
        </>,
      ),
      block(
        "quote",
        "Request 20 USDC",
        <>
          <p>
            Replace both placeholders. This example protects 2 XLM above the
            minimum balance and limits slippage to 0.5% per conversion.
          </p>
          <Code js={intent} />
          <p>
            Read <code>estimate</code> and <code>cap</code> in each input asset.
            Each <code>output</code> is in USDC. The outputs must add up to
            exactly 20. See <a href="/docs/quotes#plan">how to read the plan</a>
            .
          </p>
        </>,
      ),
      block(
        "build",
        "Get the unsigned transaction",
        <>
          <p>
            Build before the quote expires. If the route changes, get a new
            quote and review the new amounts.
          </p>
          <Code
            js={`const built = await api("/build", { id });
if (built.hash !== hash) throw new Error("Hash changed");

const check = await api("/verify", {
  id, xdr: built.xdr, signed: false
});
if (check.hash !== hash) throw new Error("Verification failed");`}
          />
          <Note>
            <b>Stop here for a dry run.</b> The server checked the envelope
            against its stored plan. Before requesting a signature,
            independently{" "}
            <a href="/docs/signing">verify the transaction locally</a> against
            the user’s instructions.
          </Note>
        </>,
      ),
    ],
  },
  {
    slug: "assets",
    group: "Get started",
    name: "Assets & trustlines",
    title: "Assets and trustlines",
    words:
      "issuer XLM balances sponsorship sponsored owner payer reserve enabled /setup/verify trust limit",
    lead: "On Stellar, an issued asset is identified by its code and issuer together. A trustline is the account’s permission to hold that specific asset.",
    sections: [
      block(
        "issuers",
        "Supported issuers",
        <>
          <RouteName value="GET /assets" />
          <p>
            These four assets can fund a payment or be its output. Availability
            depends on the account and current market liquidity.
          </p>
          {coins.map((c) => (
            <div className={s.issuer} key={c}>
              <Token coin={c} />
              <code>{c}</code>
              {issuers[c] && (
                <CopyButton value={issuers[c]} label={c + " issuer"} />
              )}
              <code>
                {issuers[c] ?? "Native Stellar asset · no issuer or trustline"}
              </code>
            </div>
          ))}
        </>,
      ),
      block(
        "balances",
        "Balances and receiving room",
        <>
          <RouteName value="GET /prices" />
          <p>
            The <code>usd</code> object maps each supported asset to its
            approximate dollar price per unit as a decimal string. Multiply each
            eligible balance by its price and sum the results. Hide the estimate
            if prices are unavailable. Use a quote to check what a recipient can
            receive after fees and conversion costs.
          </p>
          <RouteName value="GET /balances/{source}" />
          <p>
            Use the sender’s <code>G</code> address. The endpoint checks that
            the master key can sign. It returns the ledger number, the base
            reserve in XLM and one entry per supported asset in{" "}
            <code>balances</code>.
          </p>
          <p>
            The <code>reserve</code> object explains the XLM minimum. Add
            <code> account</code>, one <code>baseReserve</code> for each
            supported asset in <code>trustlines</code>, <code>other</code>
            (all remaining entries) and <code>sponsoring</code>. Subtract
            <code> sponsored</code> to get <code>total</code>. Amounts are XLM
            decimal strings. <code>sellingLiabilities</code> reduces available
            XLM separately. For self-payments, use the full output balance for
            the final target and the available amounts for funding estimates.
          </p>
          <Code
            js={
              'const account = await api("/balances/" + intent.source);\nconsole.table(account.balances);'
            }
          />
          <Table
            head={["Field", "Meaning"]}
            rows={[
              [
                <code>enabled</code>,
                <>
                  <code>true</code> for the native asset or an authorized
                  trustline. Otherwise <code>false</code>.
                </>,
              ],
              [
                <code>balance</code>,
                "Current ledger balance, including reserves and funds committed to offers. Use this to check a self-conversion target.",
              ],
              [
                <code>available</code>,
                "Balance after selling liabilities and the account’s XLM reserve, before network fees and user protections.",
              ],
              [
                <code>room</code>,
                "How much more the account can receive after buying liabilities. For issued assets this depends on the trustline limit.",
              ],
            ]}
          />
          <p>
            For a transfer to another wallet the recipient needs room for the
            entire payment. For a self-conversion only the new credits need
            room. In <code>single</code> mode, the sender also needs room for
            the amount converted into the output asset. If a line is missing,
            ask the owner to add it in their wallet, then refresh balances and
            requote. Alternatively, agree on another asset.
          </p>
        </>,
      ),
      block(
        "setup",
        "Permanent setup and sponsorship",
        <>
          <RouteName value="POST /setup" />
          <p>
            Request a separate transaction only after the owner agrees. Set{" "}
            <code>payer</code> to the owner for self-funded setup. For
            sponsorship, use the sponsor’s <code>G</code> address. Set{" "}
            <code>coin</code> to <code>USDC</code>, <code>EURC</code> or{" "}
            <code>PYUSD</code>. Both parties must sign when the addresses
            differ.
          </p>
          <Code
            js={`const setupIntent = {
  payer: "REPLACE_WITH_PAYER_G_ADDRESS",
  owner: "REPLACE_WITH_OWNER_G_ADDRESS",
  coin: "USDC"
};
const setup = await api("/setup", setupIntent);
const { details, reserve, signers, xdr } = setup;`}
          />
          <p>
            Display the issuer, maximum trust limit (
            <code>922337203685.4775807</code>), reserve in XLM and fees. The
            payer commits one base reserve until the line is removed or
            sponsorship changes. The fee is separate. Self-funded setup has one
            operation. Sponsored setup has three.
          </p>
          <Note warn>
            Decode the setup separately. Permit only the exact positive
            trustline and required sponsorship operations. Never allow deletion.
            Avoid concurrent edits because an existing trustline’s limit could
            change.
          </Note>
          <RouteName value="POST /setup/verify" />
          <p>
            After collecting every required signature on the same envelope, pass
            the original details and reserve back unchanged. Supply{" "}
            <code>signedSetupXdr</code> from the wallets.
          </p>
          <Code
            js={`const verified = await api("/setup/verify", {
  intent: setupIntent, details, reserve, xdr: signedSetupXdr
});`}
          />
          <p>
            Compare the returned hash with the locally decoded setup and check
            the signers and reserve. Submit the verified setup through Stellar
            separately, wait for confirmation and reload balances. Fuse’s
            payment relay accepts payment envelopes only. Setup does not pay the
            recipient.
          </p>
        </>,
      ),
    ],
  },
  {
    slug: "quotes",
    group: "Payments",
    name: "Quotes & routing",
    title: "Quotes and routing",
    words:
      "INSUFFICIENT_FUNDS NO_LIQUIDITY_FOUND SPEND_LIMIT NO_SAFE_ROUTE FUNDING_RESTRICTED PRICE_LIMIT MARKET_OVERLAP INSUFFICIENT_XLM POST /quotes maxSlippageBps exclude protect memoType basis points amounts delivery strict receive legs paths fee",
    lead: "Specify exactly what the recipient should get. Fuse finds a combination of balances that can cover it within the sender’s limits.",
    sections: [
      block(
        "intent",
        "Payment inputs",
        <>
          <RouteName value="POST /quotes" />
          <p>
            Send one JSON object. The first four fields are required. Omit
            unused options and reject unknown fields in your client.
          </p>
          <Code
            data={{
              source: "REPLACE_WITH_SENDER_G_ADDRESS",
              destination: "REPLACE_WITH_RECIPIENT_G_OR_M_ADDRESS",
              receiveAsset: "USDC",
              receiveAmount: "20",
              mode: "single",
              protect: { XLM: "2" },
              exclude: ["PYUSD"],
              maxSlippageBps: 50,
            }}
          />
          <Table
            head={["Required", "Accepted value"]}
            rows={[
              [
                <code>source</code>,
                <>
                  A funded <code>G</code> address whose master key can authorize
                  the payment alone.
                </>,
              ],
              [
                <code>destination</code>,
                <>
                  A funded <code>G</code> address or multiplexed <code>M</code>{" "}
                  address. Fuse excludes its supported issuer accounts. Use the
                  same G address as <code>source</code> to{" "}
                  <a href="#self">target a final balance</a>.
                </>,
              ],
              [
                <code>receiveAsset</code>,
                <>
                  <code>USDC</code>, <code>XLM</code>, <code>EURC</code> or{" "}
                  <code>PYUSD</code>.
                </>,
              ],
              [
                <code>receiveAmount</code>,
                <>
                  A positive decimal string with up to seven fractional digits,
                  such as <code>"20.5"</code>. Omit commas and scientific
                  notation. For a self-conversion in <code>single</code> mode,
                  enter the desired final balance.
                </>,
              ],
            ]}
          />
          <Table
            head={["Optional", "Effect and default"]}
            rows={[
              [
                <code>mode</code>,
                <>
                  <code>single</code> by default. Use <code>direct</code> only
                  if the recipient can reconcile multiple credits.{" "}
                  <a href="#modes">Compare delivery modes</a>.
                </>,
              ],
              [
                <code>protect</code>,
                <>
                  Minimum to keep above reserves, such as{" "}
                  <code>{'{"XLM":"2"}'}</code>. Defaults to <code>{"{}"}</code>.
                </>,
              ],
              [
                <code>exclude</code>,
                <>
                  Omit up to four funding assets, such as <code>["PYUSD"]</code>
                  . Defaults to <code>[]</code>. XLM fees still apply.
                </>,
              ],
              [
                <code>maxSlippageBps</code>,
                <>
                  Integer from <code>0</code> to <code>100</code>. Defaults to{" "}
                  <code>75</code>. Set <code>50</code> to allow at most 0.5%
                  above each conversion estimate.
                </>,
              ],
              [
                <code>memo</code>,
                <>
                  Defaults to <code>""</code>. Text is limited to 28 UTF-8
                  bytes. Avoid control characters.
                </>,
              ],
              [
                <code>memoType</code>,
                <>
                  Defaults to <code>text</code>. For <code>id</code>, send{" "}
                  <code>memo</code> as an unsigned 64-bit decimal string without
                  leading zeros, except <code>"0"</code>.{" "}
                  <a href="#memos">See memo examples</a>.
                </>,
              ],
            ]}
          />
          <Note>
            Copy exchange deposit instructions exactly. Confirm the asset
            issuer, network, memo type, memo value and accepted delivery mode
            with the recipient.
          </Note>
        </>,
      ),
      block(
        "plan",
        "Read the payment plan",
        <>
          <p>
            The response contains <code>id</code> for subsequent requests,{" "}
            <code>hash</code> for tracking and <code>plan</code> for review.
            This illustrative plan uses two balances to deliver 20 USDC.
          </p>
          <Table
            head={["Input", "Estimate", "Maximum", "USDC out"]}
            rows={[
              [<code>USDC</code>, "8", "8", "8"],
              [<code>XLM</code>, "60", "60.30", "12"],
            ]}
          />
          <p>
            The sender spends 8 USDC and at most 60.30 XLM, plus the network
            fee. The recipient gets exactly 20 USDC if the transaction succeeds.
            The example uses hypothetical prices.
          </p>
          <details>
            <summary>
              Example <code>plan.legs</code>
            </summary>
            <Code
              data={[
                {
                  coin: "USDC",
                  estimate: "8.0000000",
                  cap: "8.0000000",
                  output: "8.0000000",
                  path: [],
                  bps: 0,
                },
                {
                  coin: "XLM",
                  estimate: "60.0000000",
                  cap: "60.3000000",
                  output: "12.0000000",
                  path: [],
                  bps: 50,
                },
              ]}
            />
          </details>
          <p>
            Each leg’s <code>path</code> lists intermediate assets only. An
            empty path can still involve a conversion. The allowed{" "}
            <code>bps</code> may be lower than requested. The cap rounds down to
            a whole atomic unit. Use integer arithmetic or a decimal library for
            money.
          </p>
          <Table
            head={["Plan field", "How to use it"]}
            rows={[
              [
                <code>intent</code>,
                "Compare the normalized request, including defaults, with the original input.",
              ],
              [
                <code>startingBalance</code>,
                <>
                  Present for <a href="#self">final-balance quotes</a>. Compare
                  it with <code>balance</code> from the balances endpoint. Never
                  count this value as a debit.
                </>,
              ],
              [
                <code>fee</code>,
                "Maximum total fee in stroops as a string. 10,000,000 stroops equal 1 XLM.",
              ],
              [
                <code>ledger</code>,
                "Ledger sequence used to prepare the quote.",
              ],
              [
                <code>sequence</code>,
                "Sender’s account sequence before the transaction. The transaction uses the next number.",
              ],
              [
                <>
                  <code>quoted</code>, <code>expires</code>
                </>,
                "Unix seconds. Quotes last 75 seconds. Leave time for wallet approval and fresh checks.",
              ],
            ]}
          />
          <p>
            Fuse budgets the greater of <code>1,000</code> stroops and the
            ledger base fee per operation. At <code>1,000</code> stroops, three
            swaps cost up to <code>0.0003 XLM</code>. Adding a final payment
            increases the limit to <code>0.0004 XLM</code>. The receipt shows
            the actual fee. Account and trustline reserves are separate.
          </p>
        </>,
      ),
      block(
        "modes",
        "Single or direct delivery",
        <>
          <p>
            <code>single</code> converts funds back to the sender first, then
            delivers one payment. Prefer this mode for invoices. The sender must
            be able to hold the output asset.
          </p>
          <p>
            <code>direct</code> delivers each leg to the recipient. One
            transaction hash can represent several credits. Choose this only
            when the recipient can sum all of them. Both modes are atomic.
          </p>
          <p>
            With the same G address on both sides, <code>single</code> stops
            after the swaps. See <a href="#self">target a final balance</a>.
          </p>
          <p>
            Fuse uses Stellar’s{" "}
            <a href="https://developers.stellar.org/docs/build/guides/transactions/path-payments">
              strict-receive path payments
            </a>{" "}
            for conversions. Routing avoids shared markets across legs. A valid
            quote cannot reserve liquidity, and a bounded search can miss a
            route.
          </p>
        </>,
      ),
      block(
        "self",
        "Target a final balance",
        <>
          <p>
            If your wallet holds <code>2 USDC</code> and you want{" "}
            <code>5 USDC</code> in total, request <code>"5"</code>. Fuse
            converts other assets into exactly <code>3 USDC</code> back to your
            wallet. There is no final payment operation.
          </p>
          <Code
            js={
              'const self = { source, destination: source, receiveAsset: "USDC", mode: "single" };\nconst { plan } = await api("/quotes", { ...self, receiveAmount: "5" });\nconst max = await api("/quotes/max", self);\nconsole.log(plan.startingBalance, max.plan.intent.receiveAmount);'
            }
          />
          <p>
            <code>startingBalance</code> counts the full output balance once.
            Each entry in <code>legs</code> is a swap. Add their{" "}
            <code>output</code> values to the starting balance to check the
            target. For <code>XLM</code>, subtract the fee limit in XLM. The
            target includes reserved XLM and a lower fee can leave the wallet
            above target.
          </p>
          <p>
            The API checks the starting balance again at build and submission.
            Another incoming payment can still change the balance before
            settlement. The transaction fixes the swap outputs. Refresh balances
            to see the final ledger state.
          </p>
          <p>
            To request only the additional amount as in earlier integrations,
            use <code>direct</code> with the receive asset in{" "}
            <code>exclude</code>. In that mode a request for <code>"5"</code>{" "}
            adds five units to whatever you already hold.
          </p>
        </>,
      ),
      block(
        "memos",
        "Exchange deposit memos",
        <>
          <p>
            Some exchanges share one Stellar address across customers. The
            address routes funds to the exchange. The memo tells the exchange
            which customer to credit. Use the exact type and value from the
            deposit screen.
          </p>
          <p>
            For a numeric memo ID, send a string even when the ID looks like a
            small number.
          </p>
          <Code data={{ memoType: "id", memo: "482913" }} />
          <p>
            For a text memo, preserve every character, including leading zeros.
            These examples show only the memo fields.
          </p>
          <Code data={{ memoType: "text", memo: "00482913" }} />
          <Note warn>
            One memo applies to the entire transaction. It is public. Never
            include private information. A successful payment with the wrong
            memo may need exchange support. A multiplexed <code>M</code> address
            embeds an ID. Preserve the full address and follow the recipient’s
            instructions for any separate memo.
          </Note>
        </>,
      ),
      block(
        "no-safe-route",
        "When balances cannot cover a payment",
        <>
          <p>
            If Fuse can establish that even the best price it accepts cannot
            cover the amount, <code>POST /quotes</code> and{" "}
            <code>POST /demo</code> return <code>422</code> with this body. No
            payment is created.
          </p>
          <Code
            data={{
              code: "INSUFFICIENT_FUNDS",
              error:
                "Spendable balances cannot cover this amount within Fuse’s price limits. Add funds or try a smaller payment.",
            }}
          />
          <p>
            Branch on <code>code</code>. Display <code>error</code> to the user.
            Other <code>422</code> responses can have different causes.
          </p>
          <Table
            head={["Code", "What to do"]}
            rows={[
              [
                <code>TARGET_ALREADY_MET</code>,
                "Your existing balance meets or exceeds the self-conversion target. Choose a higher target to convert more.",
              ],
              [
                <code>INSUFFICIENT_FUNDS</code>,
                "Add funds or request less. Even an optimistic estimate after reserves and the minimum fee falls short.",
              ],
              [
                <code>FUNDING_RESTRICTED</code>,
                "Review excluded assets and protected balances. Changing these settings may help, but a new quote is still required.",
              ],
              [
                <code>INSUFFICIENT_XLM</code>,
                "Leave enough XLM for fees after reserves and protected amounts.",
              ],
              [
                <code>NO_LIQUIDITY_FOUND</code>,
                "The amounts checked returned no supported paths. Try a smaller amount or check again later.",
              ],
              [
                <code>PRICE_LIMIT</code>,
                "The conversion price or maximum spend falls outside the reference price range. Try a different asset or wait.",
              ],
              [
                <code>SPEND_LIMIT</code>,
                "The quoted maximum exceeds an available input balance. Review funding limits or request less.",
              ],
              [
                <code>MARKET_OVERLAP</code>,
                "The split requires reusing a market. Try a different mix of assets.",
              ],
              [
                <code>NO_SAFE_ROUTE</code>,
                "The search could not isolate one cause. Inspect blockers when present.",
              ],
            ]}
          />
          <p>
            A failed search describes the routes checked. It cannot rule out
            every possible split. For mixed failures, <code>blockers</code>{" "}
            lists observed reasons in no particular order. For example, some
            quotes exceeded a balance and others would reuse a market.
          </p>
          <Code
            data={{
              code: "NO_SAFE_ROUTE",
              error:
                "No safe route. Check available balances, price limits or try a smaller payment.",
              blockers: ["SPEND_LIMIT", "MARKET_OVERLAP"],
            }}
          />
          <p>
            Offer to <a href="#capacity">estimate capacity</a>, change the
            funding settings or let the user enter a smaller amount. Request a
            fresh quote before continuing. Never reduce an invoice amount
            automatically.
          </p>
          <p>
            To reproduce this without a wallet, open the{" "}
            <a href="/app/demo">demo</a>, leave the default balances and enter{" "}
            <code>100</code> USDC. See{" "}
            <a href="/docs/errors#routing">other payment blockers</a> for
            trustline and account checks.
          </p>
        </>,
      ),
      block(
        "max",
        "Quote the maximum amount",
        <>
          <RouteName value="POST /quotes/max" />
          <p>
            Use this for a Max button. Send the{" "}
            <a href="#intent">payment inputs</a> without{" "}
            <code>receiveAmount</code>. Include the recipient so Fuse can check
            how much the account can receive.
          </p>
          <Code
            js={
              'const { receiveAmount, ...settings } = intent;\nconst { id, hash, plan } = await api("/quotes/max", settings);\nconst amount = plan.intent.receiveAmount;'
            }
          />
          <p>
            <code>xlmBuffer</code> is an optional decimal string for Max only.
            It defaults to <code>"0.01"</code> XLM for future fees. Set it to{" "}
            <code>"0"</code> to turn it off. Use up to seven decimal places. The
            buffer stays in the wallet above reserves and the current fee limit.
          </p>
          <p>
            Fuse uses the larger of <code>xlmBuffer</code> and{" "}
            <code>protect.XLM</code>. For example, keeping <code>"1"</code> XLM
            with a buffer of <code>"0.01"</code> keeps <code>1</code> XLM total.
            Check the effective minimum in <code>plan.intent.protect.XLM</code>{" "}
            (absent means zero). The sender must have this minimum plus the fee
            available before swaps.
          </p>
          <Code
            js={
              'const custom = await api("/quotes/max", { ...settings, xlmBuffer: "0.05" });\nconst keep = custom.plan.intent.protect.XLM ?? "0";'
            }
          />
          <p>
            At a fee bid of <code>0.0001 XLM</code> per operation,{" "}
            <code>0.01 XLM</code> covers the fee limits of <code>25</code>{" "}
            four-operation Fuse payments. Network conditions and smart contract
            fees vary. There is no guaranteed transaction count.
          </p>
          <p>
            Fill the amount field without opening a wallet prompt. If the user
            keeps Max selected, request a fresh maximum at review and highlight
            any change. When the user edits the amount, switch to{" "}
            <code>POST /quotes</code> for that exact amount.
          </p>
          <p>
            Show <code>amount</code>, each debit limit and the network fee for
            review. Use the returned <code>id</code> with{" "}
            <code>POST /build</code>. Request a fresh maximum after expiry or
            any change to the inputs.
          </p>
          <p>
            Fuse checks available balances, reserves, <code>protect</code>,{" "}
            <code>exclude</code>, fees and trustline limits. It verifies exact
            output against live routes. The search is bounded and liquidity can
            change. Slippage limits and rounding can leave small balances
            behind.
          </p>
          <p>
            For a <a href="#self">final-balance target</a>, Max and capacity
            include the starting balance. Use <a href="#capacity">capacity</a>{" "}
            for an estimate without a payment plan.
          </p>
        </>,
      ),
      block(
        "capacity",
        "Estimate capacity",
        <>
          <RouteName value="POST /capacity" />
          <p>
            Pass the same complete intent, including a positive amount. Use the{" "}
            <a href="/docs/quickstart#client">quickstart helper</a> for this and
            subsequent JavaScript snippets.
          </p>
          <Code
            js={
              'const { indicative, portfolioUSD } = await api("/capacity", intent);'
            }
          />
          <p>
            <code>portfolioUSD</code> values available enabled balances before
            user exclusions and protections. <code>indicative</code> estimates
            the payable amount in the requested asset under routing constraints.
            Capacity and exact quotes apply no automatic Max buffer. Pass the
            same effective minimum in <code>protect.XLM</code> to match that
            constraint. Always request a quote for the actual amount.
          </p>
        </>,
      ),
    ],
  },
  {
    slug: "signing",
    group: "Payments",
    name: "Build & sign",
    title: "Build and sign safely",
    words:
      "XDR envelope decode verify signature SDK Stellar wallet Varial LOBSTR xBull /verify /build",
    lead: "The API prepares the transaction. Your app checks what it does, and the wallet decides whether to sign it.",
    sections: [
      block(
        "build",
        "Build unsigned XDR",
        <>
          <RouteName value="POST /build" />
          <p>
            Use the quote ID from the <a href="/docs/quickstart">quickstart</a>.
            XDR is the encoded Stellar transaction. Fuse rechecks the account
            sequence, funds, expiry and conversion paths before returning it.
          </p>
          <Code
            js={
              'const { xdr, hash: builtHash } = await api("/build", { id });\nif (builtHash !== hash) throw new Error("Unexpected hash");'
            }
          />
          <p>
            A changed route or expired quote requires fresh review. Never
            silently increase a spending limit.
          </p>
        </>,
      ),
      block(
        "review",
        "Review locally",
        <>
          <p>
            Decode the envelope on the signing device. This example uses{" "}
            <code>@stellar/stellar-sdk</code> version 17.4.0 and checks the
            envelope header. The operation checks below are also required.
          </p>
          <Code
            js={`import { Networks, Transaction, TransactionBuilder }
  from "@stellar/stellar-sdk";

const hex = bytes => Array.from(bytes, byte =>
  byte.toString(16).padStart(2, "0")
).join("");
const tx = TransactionBuilder.fromXDR(xdr, Networks.PUBLIC);
if (
  !(tx instanceof Transaction) ||
  tx.signatures.length !== 0 ||
  tx.source !== intent.source ||
  BigInt(tx.sequence) !== BigInt(plan.sequence) + 1n ||
  String(tx.fee) !== plan.fee ||
  Number(tx.timeBounds?.minTime) !== 0 ||
  Number(tx.timeBounds?.maxTime) !== plan.expires ||
  plan.expires * 1000 <= Date.now() ||
  hex(tx.hash()) !== hash
) throw new Error("Unexpected transaction");`}
          />
          <ol>
            <li>
              Compare the plan with the original request, memo and delivery
              mode. Show the full destination, asset issuers, exact output, fee
              and per-asset caps.
            </li>
            <li>
              Check every operation in order. Allow only payments and
              strict-receive path payments. Reject extra operations, unexpected
              source overrides, trustline edits or other changes.
            </li>
            <li>
              Match each path, issuer, destination, output and maximum input to
              the reviewed plan. Check the total delivered amount and protected
              balances, including fees.
            </li>
          </ol>
          <Note warn>
            A matching hash alone cannot prove the plan matches the user’s
            instructions. Stop if any field or operation differs.
          </Note>
        </>,
      ),
      block(
        "wallet",
        "Ask the wallet to sign",
        <>
          <p>
            Request a signature only after local review and explicit approval.
            Here is the wallet step for an already connected Varial account
            using <code>@stellar/varial-sdk</code>.
          </p>
          <Code
            js={`const wallet = await import("@stellar/varial-sdk");
const { address } = await wallet.getAddress();
const { networkPassphrase } = await wallet.getNetworkDetails();
if (address !== intent.source || networkPassphrase !== Networks.PUBLIC) {
  throw new Error("Wallet or network changed");
}
const { signedTxXdr: signedXdr } = await wallet.signTransaction(xdr, {
  address, networkPassphrase
});
if (!signedXdr) throw new Error("Signature declined");`}
          />
          <p>
            If the wallet rejects the request, stop. Decode the signed envelope
            again and verify the signature against the reviewed transaction
            hash. A signed envelope can authorize payment. Keep it in memory and
            out of logs.
          </p>
          <Code
            js={`import { Keypair } from "@stellar/stellar-sdk";

const signed = TransactionBuilder.fromXDR(signedXdr, Networks.PUBLIC);
if (
  !(signed instanceof Transaction) ||
  hex(signed.hash()) !== hash ||
  signed.signatures.length !== 1 ||
  !Keypair.fromPublicKey(intent.source).verify(
    tx.hash(), signed.signatures[0].signature
  )
) throw new Error("Invalid signed transaction");`}
          />
        </>,
      ),
      block(
        "verify",
        "Check against the stored plan",
        <>
          <RouteName value="POST /verify" />
          <p>
            As an additional check, ask Fuse to verify the envelope. Set{" "}
            <code>signed</code> to <code>false</code> for an unsigned envelope
            or <code>true</code> for a signed one. Verification does not submit
            the payment.
          </p>
          <Code
            js={`const verified = await api("/verify", {
  id, xdr: signedXdr, signed: true
});
if (verified.hash !== hash) throw new Error("Hash mismatch");`}
          />
        </>,
      ),
    ],
  },
  {
    slug: "submission",
    group: "Payments",
    name: "Submit & track",
    title: "Submit and track a payment",
    words:
      "receipt debits operations settlement poll POST /submit GET /status/{hash}",
    lead: "Persist the payment hash before the first submission. Use it to find the result even if the browser closes or the network drops.",
    sections: [
      block(
        "submit",
        "Submit once",
        <>
          <RouteName value="POST /submit" />
          <Note warn>
            <b>This sends real funds.</b> Continue only after{" "}
            <a href="/docs/signing">local verification and wallet approval</a>.
            Use one submission channel. Prevent another payment from the same
            source while this one is unresolved.
          </Note>
          <p>
            The browser example saves a recovery record scoped to the sender.
            Keep an equivalent durable record in your application. Use a
            per-source lock across tabs or workers.
          </p>
          <Code
            js={`const key = "fuse:active:" + intent.source;
if (localStorage.getItem(key)) throw new Error("Check previous payment");
localStorage.setItem(key, JSON.stringify({ id, hash, expires: plan.expires }));

const result = await api("/submit", { id, xdr: signedXdr });
if (result.hash !== hash) throw new Error("Check original hash");`}
          />
          <p>
            Any interruption after saving the record requires a{" "}
            <a href="/docs/recovery">status check</a>. An HTTP success can still
            return <code>pending</code> or <code>failed</code>.
          </p>
        </>,
      ),
      block(
        "status",
        "Check settlement",
        <>
          <RouteName value="GET /status/{hash}" />
          <p>
            Use the original 64-character lowercase transaction hash. Check
            every five seconds while unresolved. The example stops after twelve
            checks so your app can show a recovery action.
          </p>
          <Code
            js={`async function track(hash) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const state = await api("/status/" + hash);
    if (state.hash !== hash) throw new Error("Hash mismatch");
    if (["confirmed", "failed", "expired"].includes(state.status)) {
      return state;
    }
    await new Promise(resolve => setTimeout(resolve, 5000));
  }
  throw new Error("Still unresolved. Keep the original hash.");
}`}
          />
          <p>
            On a polling error, keep the record and follow{" "}
            <a href="/docs/recovery#missing">recovery instructions</a>. Archive
            the final result by hash and clear only the matching active record
            once settlement is resolved.
          </p>
        </>,
      ),
      block(
        "receipt",
        "Read the receipt",
        <>
          <p>
            The response includes <code>hash</code>, <code>status</code>,{" "}
            <code>expires</code> and <code>receipt</code>, which can be{" "}
            <code>null</code>. Only show “Paid” for <code>confirmed</code>.
          </p>
          <Table
            head={["Receipt field", "Meaning"]}
            rows={[
              [
                <>
                  <code>ledger</code>, <code>closed</code>
                </>,
                "Ledger number and close timestamp for an included transaction.",
              ],
              [
                <code>fee</code>,
                "Actual fee charged in stroops. Account for this separately from funding debits.",
              ],
              [
                <code>debits</code>,
                "Per-asset amount spent, alongside the original estimate and cap.",
              ],
              [
                <code>operations</code>,
                <>
                  Individual credits and debits with IDs and destinations. In{" "}
                  <code>single</code> mode conversions to the sender are
                  internal.
                </>,
              ],
              [
                <code>error</code>,
                "Settlement succeeded but receipt details are incomplete. Fetch status again without resubmitting.",
              ],
            ]}
          />
          <p>
            For self-conversions the receipt reports the swaps only. The
            starting balance stays in the account and never appears as a debit.
          </p>
          <Code
            js={`const state = await track(hash);
if (state.status === "confirmed") {
  if (state.receipt?.debits) console.table(state.receipt.debits);
  else console.info("Paid. Receipt details are still loading.");
}`}
          />
          <p>
            Use your own order reference and the hash to prevent duplicate
            fulfillment. In <code>direct</code> mode, reconcile all recipient
            credits before marking an invoice paid.
          </p>
        </>,
      ),
    ],
  },
  {
    slug: "recovery",
    group: "Payments",
    name: "Payment recovery",
    title: "Recover an interrupted payment",
    words:
      "pending unknown expired failed confirmed built quoted 404 retry interrupted timeout lost duplicate",
    lead: "If a submission times out, look up the original hash first. A missing response can mean the payment has already landed.",
    sections: [
      block(
        "states",
        "Decide what to do next",
        <>
          <Table
            head={["Status", "Next action"]}
            rows={[
              [
                <code>quoted</code>,
                "A plan exists. If this was just a quote, build it before signing.",
              ],
              [
                <code>built</code>,
                "Fuse built the envelope. After an interrupted submit, check the original hash and retry only the same signed envelope while valid.",
              ],
              [
                <code>pending</code>,
                "Relay is in progress or waiting for inclusion. Poll by hash. Do not resubmit.",
              ],
              [
                <code>unknown</code>,
                "Inclusion is unresolved. Keep checking. An identical retry may be possible while valid.",
              ],
              [
                <code>confirmed</code>,
                "Payment succeeded. A receipt error means details are still loading. Never pay again for this order.",
              ],
              [
                <code>failed</code>,
                "The transaction was included but its operations failed. Check the fee and reason before requesting a new quote and approval.",
              ],
              [
                <code>expired</code>,
                "Fuse found no inclusion after expiry. If payment is still needed, start a fresh quote and get new approval.",
              ],
            ]}
          />
          <Note warn>
            Local clock expiry alone cannot tell you whether a transaction was
            included earlier. Never issue a replacement while the first payment
            might have settled.
          </Note>
        </>,
      ),
      block(
        "retry",
        "Retry the identical envelope",
        <>
          <p>
            Use this only after an interrupted submission, with the same quote
            ID and byte-for-byte identical signed XDR still in memory. Check
            status immediately beforehand. Set <code>retry</code> to{" "}
            <code>true</code> only for a deliberate retry. It defaults to{" "}
            <code>false</code>. For an <code>unknown</code> payment, Fuse limits
            relay attempts to three total and requires at least ten seconds
            between them.
          </p>
          <Code
            js={`const current = await api("/status/" + hash);
if (
  current.hash === hash &&
  ["built", "unknown"].includes(current.status) &&
  Date.now() + 5000 < current.expires * 1000
) {
  await api("/submit", { id, xdr: signedXdr, retry: true });
}`}
          />
          <p>
            Continue checking the original hash. Never loop on submission. If
            the signed envelope is gone, keep reconciling the hash instead of
            signing another transaction.
          </p>
        </>,
      ),
      block(
        "missing",
        "Missing record or unavailable API",
        <>
          <p>
            A 404 means Fuse cannot find the local record. Resolved records are
            normally cleaned up about 24 hours after expiry. Unresolved relay
            records are retained for reconciliation.
          </p>
          <p>
            Look up the original hash on Stellar mainnet using an independent
            ledger source. Verify the destination, amounts and result. A single
            missing lookup is inconclusive. If you cannot establish the outcome,
            keep the order unresolved and escalate for review.
          </p>
        </>,
      ),
    ],
  },
  {
    slug: "api",
    group: "Reference",
    name: "API endpoints",
    title: "API reference",
    words:
      "OpenAPI specification base URL JSON methods authentication API key X-API-Key developer",
    lead: "All Fuse API endpoints use the same mainnet base URL. Select a path for its request fields, response and examples.",
    sections: [
      block(
        "endpoints",
        "Endpoints",
        <>
          <div className={s.url}>
            <code>{base}</code>
            <CopyButton value={base} label="base URL" />
          </div>
          {endpoints.map(([method, description, url]) => (
            <a className={s.endpoint} key={method} href={"/docs/" + url}>
              <RouteName value={method} />
              <span>{description}</span>
              <ArrowRight size={15} />
            </a>
          ))}
          <p>
            <a href="https://api.fuse.chrismg.dev/openapi.json">
              OpenAPI 3.1 specification ↗
            </a>{" "}
            includes the request and response schemas. The schema uses full
            paths including <code>/v1</code>.
          </p>
        </>,
      ),
      block(
        "demo",
        "Preview a payment",
        <>
          <RouteName value="POST /demo" />
          <p>
            Supply simulated spendable balances for all four assets, including
            zeros. Use decimal strings with up to seven fractional digits and at
            most six whole digits. The requested amount must be positive. The
            preview uses live liquidity and assumes the recipient can receive
            the asset.
          </p>
          <Code
            js={`const preview = await api("/demo", {
  balances: { XLM: "50", USDC: "8", EURC: "4", PYUSD: "4" },
  receiveAsset: "USDC",
  receiveAmount: "20"
});
console.table(preview.legs);`}
          />
          <p>
            The response includes <code>simulation: true</code>, the requested
            asset and amount, <code>legs</code>, <code>feeXLM</code>, the ledger
            and quote timestamps. It has no quote ID and cannot be built or
            submitted. See <a href="/docs/quotes#no-safe-route">route errors</a>
            .
          </p>
        </>,
      ),
      block(
        "auth",
        "Authentication",
        <>
          <p>
            Anonymous access is enabled. If you have a developer key, set{" "}
            <code>X-API-Key</code> on your server. Keep it out of browser
            bundles, logs and public repositories. It cannot authorize a wallet
            transaction.
          </p>
          <Code
            js={`// Server only
const response = await fetch("${base}/assets", {
  headers: { "X-API-Key": process.env.FUSE_API_KEY }
});`}
          />
        </>,
      ),
      block(
        "formats",
        "Data formats",
        <>
          <p>
            POST requests require <code>Content-Type: application/json</code>.
            Send decimal amounts and sequence numbers as strings, Unix
            timestamps in seconds and slippage in integer basis points. Network
            fees are denominated in stroops.
          </p>
          <p>
            Use the UUID <code>id</code> to build, verify and submit. Use the
            transaction <code>hash</code> to track settlement. Check{" "}
            <a href="/docs/errors">HTTP errors</a> separately from the payment
            status.
          </p>
        </>,
      ),
    ],
  },
  {
    slug: "errors",
    group: "Reference",
    name: "Errors & limits",
    title: "Errors and rate limits",
    words:
      "429 Retry-After 400 401 404 409 422 503 throttling quotas no safe route open offers",
    lead: "Check the HTTP response before using its body. If submission may have started, preserve the hash and resolve the original payment first.",
    sections: [
      block(
        "http",
        "HTTP errors",
        <>
          <p>
            Use the HTTP status and the machine-readable <code>code</code> to
            choose a recovery path. The human-readable <code>error</code> can
            change. The{" "}
            <a href="https://api.fuse.chrismg.dev/openapi.json">
              OpenAPI schema
            </a>{" "}
            lists the codes. Handle unknown values using the HTTP status.
          </p>
          <Code
            data={{
              code: "INVALID_REQUEST",
              error: "Invalid request. Check amounts, memo and addresses.",
            }}
          />
          <Table
            head={["HTTP", "What to do"]}
            rows={[
              [
                <code>400</code>,
                "Check required fields, JSON types, memo and addresses. Remove extra request fields.",
              ],
              [<code>401</code>, "Check the developer key on your server."],
              [
                <code>404</code>,
                "For a missing status record, reconcile by hash independently.",
              ],
              [
                <code>409</code>,
                "Another payment may be in flight. Check the previous hash for this source.",
              ],
              [
                <code>422</code>,
                "The request failed a payment check. Read the reason and fix the underlying issue before continuing.",
              ],
              [
                <code>429</code>,
                "Wait for Retry-After seconds. Slow down concurrent requests.",
              ],
              [
                <code>503</code>,
                "The service or an upstream provider is unavailable. Respect Retry-After and reconcile uncertain submissions.",
              ],
            ]}
          />
          <p>
            Handle connection failures and non-JSON gateway responses too. A
            network timeout is never a reason to automatically create a second
            payment.
          </p>
        </>,
      ),
      block(
        "routing",
        "Common payment blockers",
        <>
          <ul>
            <li>
              <b>Routing.</b> Check spendable balances, fees, exclusions and
              receiving room. Liquidity can change. See the{" "}
              <a href="/docs/quotes#no-safe-route">
                quote response and recovery steps
              </a>
              .
            </li>
            <li>
              <code>MEMO_REQUIRED</code>. Ask the recipient for the required
              memo before quoting.
            </li>
            <li>
              <code>RECIPIENT_CAPACITY</code> or <code>SENDER_CAPACITY</code>.
              Check the trustline limit and buying liabilities. In{" "}
              <code>single</code> mode the sender needs room for converted funds
              before delivery.
            </li>
            <li>
              <code>OPEN_OFFERS</code>. Fuse blocks conversions when the sender
              has open offers to avoid trading against their own orders. Never
              cancel them automatically.
            </li>
            <li>
              <code>RECIPIENT_ASSET_DISABLED</code> or{" "}
              <code>SENDER_ASSET_DISABLED</code>. Check the asset issuer and
              authorization on the correct account. See{" "}
              <a href="/docs/assets">assets and trustlines</a>.
            </li>
            <li>
              <b>Sequence changed.</b> Another transaction used the account.
              Resolve any outstanding payment before building again.
            </li>
          </ul>
        </>,
      ),
      block(
        "limits",
        "Requests per minute",
        <>
          <Table
            head={["Client", "All requests", "Quotes + capacity"]}
            rows={[
              ["Anonymous IP", "240", "60"],
              ["Verified developer key", "600", "120"],
            ]}
          />
          <p>
            Within either client budget, each source wallet shares a limit of 12
            quote and capacity requests per minute. Key authentication attempts
            also share a ceiling of 1,200 per IP per minute. Avoid requesting a
            quote on every keystroke.
          </p>
          <p>
            Read <code>Retry-After</code> in seconds on 429 and 503 responses.
            For an uncertain submission, resume{" "}
            <a href="/docs/recovery">status checks</a> once the delay passes.
          </p>
        </>,
      ),
    ],
  },
];
export const pages = guides.map(({ name, slug, group, words, sections }) => ({
  name,
  group,
  words,
  url: slug ? "/docs/" + slug : "/docs",
  sections: sections.map(({ title, id }) => ({ title, id })),
}));
export function Guide({ index }: { index: number }) {
  const page = guides[index];
  return (
    <Frame current={index} pages={pages}>
      <h1>{page.title}</h1>
      <p className={s.lead}>{page.lead}</p>
      {page.sections.map(({ id, title, content }) => (
        <div key={id} className={s.block}>
          <h2 id={id}>
            <a href={"#" + id}>{title}</a>
          </h2>
          {content}
        </div>
      ))}
    </Frame>
  );
}
