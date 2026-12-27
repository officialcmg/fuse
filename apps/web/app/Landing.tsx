"use client";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  Code2,
  Plus,
} from "lucide-react";
import { Logo, Mark, Token } from "./ui";
import styles from "./Landing.module.css";

const streams = [
  { coin: "USDC", y: 48, x: 338, color: "#548bff" },
  { coin: "XLM", y: 153, x: 437, color: "#8561ff" },
  { coin: "EURC", y: 257, x: 336, color: "#4c64f9" },
  { coin: "PYUSD", y: 362, x: 426, color: "#37b6f8" },
] as const;

// The four bundles share one focal point and one animated outbound pulse.
function Convergence() {
  return (
    <div
      className={styles.art}
      role="img"
      aria-label="Example of USDC, XLM, EURC and PYUSD combining into one payment of 20 USDC."
    >
      <svg
        className={styles.tracks}
        viewBox="0 0 1500 410"
        preserveAspectRatio="none"
        aria-hidden
      >
        <defs>
          <linearGradient id="fuseOut">
            <stop stopColor="#9a80ff" />
            <stop offset=".32" stopColor="#533af4" />
            <stop offset=".67" stopColor="#9066ff" />
            <stop offset="1" stopColor="#609fff" stopOpacity=".1" />
          </linearGradient>
          {streams.map(({ coin, color }) => (
            <linearGradient id={"in" + coin} key={coin}>
              <stop stopColor={color} stopOpacity="0" />
              <stop offset=".4" stopColor={color} />
              <stop offset=".86" stopColor="#8565ff" />
              <stop offset="1" stopColor="#5531f9" />
            </linearGradient>
          ))}
        </defs>
        {streams.map(({ coin, y, x }, j) => {
          const curve = (delta: number) =>
            `M-550 ${y + delta * 12} C-150 ${y - delta * 18} 135 ${y + delta * 5} ${x} ${y + delta * 0.48} C${x + 164} ${y - delta * 1.35} 563 ${205 + delta * 4} 750 ${205 + delta * 0.4}`;
          return (
            <g key={coin} fill="none" stroke={"url(#in" + coin + ")"}>
              {Array.from({ length: 29 }, (_, i) => (
                <path
                  key={i}
                  d={curve(i - 14)}
                  opacity={0.74 - Math.abs(i - 14) * 0.035}
                  strokeWidth={i === 14 ? 3 : 1.1}
                />
              ))}
              <path
                d={curve(0)}
                pathLength="100"
                className={styles.pulse}
                style={{ animationDelay: -j * 0.13 + "s" }}
              />
            </g>
          );
        })}
        <g fill="none" stroke="url(#fuseOut)">
          {Array.from({ length: 49 }, (_, i) => {
            const d = i - 24;
            return (
              <path
                key={i}
                strokeWidth={i === 24 ? 4 : 1.3}
                opacity={0.88 - Math.abs(d) * 0.028}
                d={`M750 ${205 + d * 0.25} C865 ${205 + d * 3.3} 977 ${205 - d * 0.9} 1120 ${205 + d * 0.7} S1470 ${205 + d * 2.4} 1900 ${205 - d * 14}`}
              />
            );
          })}
          <path
            d="M750 205H1900"
            pathLength="100"
            className={styles.outPulse}
          />
        </g>
      </svg>
      {streams.map(({ coin, x, y }) => (
        <div
          key={coin}
          className={styles.inputToken}
          style={{ left: x / 15 + "%", top: y / 4.1 + "%" }}
        >
          <Token coin={coin} />
          <span>{coin}</span>
        </div>
      ))}
      <div className={styles.chip}>
        <div>
          <Mark />
        </div>
      </div>
      <div className={styles.payment}>
        <span className={styles.recipient}>Recipient receives</span>
        <div>
          <Token coin="USDC" />
          20 USDC
        </div>
        <span className={styles.check}>
          <Check size={17} strokeWidth={3} />
        </span>
      </div>
    </div>
  );
}

function Example() {
  const [amount, setAmount] = useState(20);
  const breakdown = [
    { coin: "USDC", value: 8, color: "#2979d5" },
    { coin: "PYUSD", value: Math.min(amount - 8, 7), color: "#63c5ff" },
    { coin: "XLM", value: Math.max(0, amount - 15), color: "#24213f" },
  ] as const;
  return (
    <div className={styles.example}>
      <label htmlFor="invoice">Recipient receives</label>
      <div className={styles.total} aria-live="polite">
        {amount} <span>USDC</span>
      </div>
      <input
        aria-label="Example payment in USDC"
        id="invoice"
        type="range"
        min={8}
        max={30}
        step={1}
        value={amount}
        style={{
          backgroundImage: `linear-gradient(to right,var(--violet) ${((amount - 8) / 22) * 100}%,#dadcf0 0)`,
        }}
        onChange={(e) => setAmount(Number(e.currentTarget.value))}
      />
      <div className={styles.ends}>
        <span>8 USDC</span>
        <span>30 USDC</span>
      </div>
      <div className={styles.bars}>
        {breakdown.map(({ coin, value, color }) => (
          <span
            key={coin}
            style={{ width: (100 * value) / amount + "%", background: color }}
          />
        ))}
      </div>
      {breakdown.map(({ coin, value }) => (
        <div key={coin} className={styles.line}>
          <Token coin={coin} />
          {coin === "USDC" ? "From USDC balance" : "Converted from " + coin}
          <strong>{value} USDC</strong>
        </div>
      ))}
      <small>
        Illustrative split in USDC. The app checks live rates and fees.
      </small>
    </div>
  );
}
const questions = [
  [
    "Which assets can I use?",
    "Fuse supports native XLM, USDC, EURC and PYUSD on Stellar. Each issued asset has a specific issuer. Choose which balances to use and how much of each to keep.",
  ],
  [
    "Do I need to swap first?",
    "Fuse looks for paths through Stellar’s built-in exchange and liquidity pools. If there’s a route within your limits, your wallet can sign the conversions and payment together.",
  ],
  [
    "Can I use Fuse for a checkout?",
    "Choose “One payment” when a merchant expects one credit. Include the exact amount, recipient address and any required memo. Choose “Multiple transfers” only if the recipient accepts separate credits.",
  ],
  [
    "What’s a trustline?",
    "A trustline lets a Stellar account hold an issued asset. The recipient needs one for the asset you send, unless it’s XLM. In “One payment” mode, your wallet also needs a trustline for the issued asset.",
  ],
  [
    "What if the price changes?",
    "Each swap has a maximum debit. If Stellar can’t complete every step within those limits, the payment and conversions roll back together. An included transaction can still cost a network fee.",
  ],
];
export default function Landing() {
  return (
    <div className={styles.site} id="top">
      <div className={styles.hero}>
        <header className={styles.header}>
          <Logo />
          <nav aria-label="Main navigation">
            <a href="#how">How it works</a>
            <a href="#developers">Developers</a>
            <a href="#faq">FAQ</a>
          </nav>
          <a className={styles.navButton} href="/app">
            Open app <ArrowUpRight size={17} />
          </a>
        </header>
        <div className={styles.intro}>
          <h1>
            Many balances. <span>One payment.</span>
          </h1>
          <p>
            Combine the assets in your Stellar wallet to send the exact amount
            someone needs. All in one transaction.
          </p>
          <div className={styles.actions}>
            <a href="/app" className={styles.primary}>
              Send a payment <ArrowUpRight size={20} />
            </a>
            <a href="#how" className={styles.secondary}>
              How it works <ArrowDown size={18} />
            </a>
          </div>
        </div>
        <Convergence />
      </div>
      <main className={styles.main}>
        <section id="how" className={styles.how}>
          <div>
            <div className={styles.label}>How it works</div>
            <h2>
              Only 8 USDC?
              <br />
              You can still pay 20.
            </h2>
            <p>
              Move the slider to see how your other balances could cover the
              difference.
            </p>
            <ol>
              <li>
                <strong>Set the amount.</strong> Choose what the recipient gets
                and which balances Fuse can use.
              </li>
              <li>
                <strong>Review the split.</strong> See the estimate and maximum
                spend for each asset, plus the network fee.
              </li>
              <li>
                <strong>Sign once.</strong> Approve in your wallet. Stellar
                executes the swaps and payment together.
              </li>
            </ol>
            <a className={styles.textLink} href="/app">
              Try with your wallet <ArrowUpRight size={18} />
            </a>
          </div>
          <Example />
        </section>
        <section id="developers" className={styles.developers}>
          <div className={styles.devInner}>
            <div>
              <div className={styles.label}>
                <Code2 size={18} /> For developers
              </div>
              <h2>Bring Fuse to your checkout.</h2>
              <p>
                Request a split from the API. Get an unsigned Stellar
                transaction, verify it locally and pass it to the user’s wallet
                for approval.
              </p>
              <a className={styles.primary} href="/docs">
                Read the docs <ArrowUpRight size={18} />
              </a>
            </div>
            <div className={styles.code}>
              <div>
                <Code2 size={18} />
                Payment request <span>JavaScript</span>
              </div>
              <pre>
                <code>
                  <b>const</b> intent = {"{"}
                  {"\n"} source,{"\n"} destination,{"\n"} receiveAsset:{" "}
                  <span>'USDC'</span>,{"\n"} receiveAmount: <span>'20'</span>,
                  {"\n"} mode: <span>'single'</span>
                  {"\n"}
                  {"}"}
                  {"\n\n"}
                  <b>const</b> {"{ id, plan }"} = <b>await</b> post(
                  <span>'/quotes'</span>, intent){"\n"}
                  <b>const</b> {"{ xdr }"} = <b>await</b> post(
                  <span>'/build'</span>, {"{ id }"})
                </code>
              </pre>
            </div>
          </div>
        </section>
        <section id="faq" className={styles.faq}>
          <h2>
            Questions <br />
            about Fuse
          </h2>
          <div>
            {questions.map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <Plus size={20} />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className={styles.footer}>
        <Logo />
        <a href="/app">
          Open app <ArrowUpRight size={16} />
        </a>
        <a href="/docs">
          Developer docs <ArrowUpRight size={16} />
        </a>
        <a href="#top" aria-label="Back to top">
          <ChevronDown size={18} />
        </a>
      </footer>
    </div>
  );
}
