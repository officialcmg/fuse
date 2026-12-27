"use client";
import { useState, useEffect, useRef } from "react";
import {
  ArrowUpRight,
  ArrowDownLeft,
  History,
  ChevronDown,
  Wallet,
  BookOpen,
  Copy,
  SlidersHorizontal,
  X,
  ShieldCheck,
  Plus,
  Clipboard,
  ArrowRight,
  Check,
  RefreshCw,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  coins,
  input,
  check,
  fmt,
  units,
  verify,
  validate,
  hex,
  type Coin,
  type Plan,
  type Intent,
} from "@fuse/core";
import { connect, sign, names, type Connected } from "./wallet";
import { Logo, Token, Flow } from "./ui";

const host = process.env.NEXT_PUBLIC_API_URL || "https://api.fuse.chrismg.dev";
async function api(path: string, data?: unknown) {
  const res = await fetch(host + "/v1/" + path, {
    signal: AbortSignal.timeout(24000),
    ...(data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {}),
  });
  const value = await res.json();
  if (!res.ok) throw Error(value.error || "Request failed.");
  return value;
}
const short = (s: string) => s.slice(0, 6) + "…" + s.slice(-5);
const trim = (s: string) => s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
type Balance = { coin: Coin; available: string; enabled: boolean };
type Quote = { id: string; hash: string; plan: Plan; intent: Intent };
type Status = {
  hash: string;
  status: string;
  receipt?: {
    ledger: number;
    fee: string;
    operations: {
      asset: string;
      debit: string;
      destination: string;
      credit: string;
      output: string;
      id: string;
    }[];
  };
};
const nav = [
  ["Send", ArrowUpRight],
  ["Receive", ArrowDownLeft],
  ["Activity", History],
] as const;
const terminal = (s: string) => ["confirmed", "failed", "expired"].includes(s);
const historyKey = "fuse.transactions";
function stored(): string[] {
  try {
    return JSON.parse(localStorage.getItem(historyKey) || "[]").filter(
      (s: string) => /^[0-9a-f]{64}$/.test(s),
    );
  } catch {
    return [];
  }
}
export default function Home() {
  const [tab, T] = useState("Send"),
    [modal, M] = useState(""),
    [busy, B] = useState(""),
    [error, E] = useState(""),
    [connected, W] = useState<Connected>(),
    [balances, F] = useState<Balance[]>([]),
    [amount, A] = useState("20.00"),
    [coin, C] = useState<Coin>("USDC"),
    [destination, D] = useState(""),
    [memo, H] = useState(""),
    [memoType, Y] = useState("text"),
    [memoOpen, O] = useState(false),
    [mode, G] = useState("single"),
    [exclude, U] = useState<Coin[]>([]),
    [protect, P] = useState<Partial<Record<Coin, string>>>({}),
    [bps, L] = useState(75),
    [quote, Q] = useState<Quote>(),
    [clock, K] = useState(0),
    [status, S] = useState<Status>(),
    [history, J] = useState<string[]>([]),
    [copied, V] = useState(false),
    [capacity, R] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const source = connected?.address || "";
  const remaining = quote ? quote.plan.expires - clock : 0;
  const pending = status && !terminal(status.status);
  useEffect(() => {
    J(stored());
    const last = stored()[0];
    if (last)
      api("status/" + last)
        .then((s) => {
          if (!terminal(s.status)) S(s);
        })
        .catch(() => {});
    const q = new URLSearchParams(location.search);
    if (q.has("to")) D(q.get("to") || "");
    if (coins.includes(q.get("asset") as Coin)) C(q.get("asset") as Coin);
    if (q.has("amount")) A(q.get("amount") || "");
  }, []);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  useEffect(() => {
    if (!quote) return;
    const timer = setInterval(() => K(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, [quote]);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(async () => {
      try {
        const s = await api("status/" + status.hash);
        if (terminal(s.status)) {
          S(s);
          clearInterval(timer);
          if (source) refresh(source).catch(() => {});
        }
      } catch {}
    }, 4500);
    return () => clearInterval(timer);
  }, [status, source]);
  useEffect(() => {
    R("");
  }, [coin, amount, destination, source, mode, protect, exclude, bps]);
  function open(m: string) {
    E("");
    M(m);
  }
  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    E("");
    B(label);
    try {
      await fn();
    } catch (e) {
      E(
        e instanceof Error
          ? e.message
          : "Wallet unavailable or request declined.",
      );
    } finally {
      B("");
    }
  }
  async function refresh(address: string) {
    const data = await api("balances/" + address);
    F(data.balances);
  }
  function intent() {
    const parsed = input.safeParse({
      source,
      destination,
      receiveAsset: coin,
      receiveAmount: amount,
      memo,
      memoType,
      mode,
      protect,
      exclude,
      maxSlippageBps: bps,
    });
    if (!parsed.success)
      throw Error(parsed.error.issues[0]?.message || "Check payment details.");
    return parsed.data;
  }
  async function review() {
    const i = intent(),
      q = await api("quotes", i);
    validate(q.plan, i);
    const latest = await api("balances/" + source);
    for (const l of q.plan.legs) {
      const balance = latest.balances.find((b: Balance) => b.coin === l.coin);
      check(
        balance?.enabled &&
          units(balance.available) >=
            units(l.cap) +
              units(i.protect[l.coin as Coin] || "0") +
              (l.coin === "XLM" ? BigInt(q.plan.fee) : 0n),
        "Balance changed. Refresh your quote.",
      );
    }
    K(Math.floor(Date.now() / 1000));
    Q({ ...q, intent: i });
    open("Review payment");
  }
  async function pay() {
    if (!quote || !connected) return;
    const { plan, intent, id, hash } = quote;
    const { xdr } = await api("build", { id });
    check(
      hex(verify(xdr, plan, intent).hash()) === hash,
      "Transaction changed.",
    );
    B("Approve in wallet");
    const signed = await sign(connected, xdr);
    check(
      hex(verify(signed, plan, intent, true).hash()) === hash,
      "Signature mismatch.",
    );
    const list = [hash, ...stored().filter((h) => h !== hash)].slice(0, 25);
    localStorage.setItem(historyKey, JSON.stringify(list));
    J(list);
    S({ hash, status: "pending" });
    open("Payment status");
    B("Confirming");
    try {
      S(await api("submit", { id, xdr: signed }));
    } catch {
      S({ hash, status: "unknown" });
    }
    await refresh(source).catch(() => {});
  }
  const active = balances.filter(
    (b) => b.enabled && units(b.available) > 0n && !exclude.includes(b.coin),
  );
  const rows = connected
    ? active
    : [
        { coin: "USDC" as Coin, available: "8.00" },
        { coin: "XLM" as Coin, available: "52.40" },
        { coin: "EURC" as Coin, available: "5.60" },
      ];
  const assetSelect = (
    <label className="asset">
      <Token coin={coin} />
      {coin}
      <ChevronDown size={15} />
      <select
        aria-label="Receive asset"
        value={coin}
        onChange={(e) => C(e.target.value as Coin)}
      >
        {coins.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
    </label>
  );
  const connectBtn = (
    <button
      className="primary"
      disabled={!!busy}
      onClick={() => open("Connect wallet")}
    >
      <Wallet size={19} />
      Connect wallet
    </button>
  );
  const address =
    "https://fuse.chrismg.dev/?to=" +
    source +
    "&asset=" +
    coin +
    "&amount=" +
    encodeURIComponent(amount);
  function copy(v: string) {
    run("Copying", async () => {
      await navigator.clipboard.writeText(v);
      V(true);
      setTimeout(() => V(false), 1500);
    });
  }
  const amountInput = (
    <input
      className="amount"
      aria-label="Amount"
      inputMode="decimal"
      value={amount}
      style={{ fontSize: amount.length > 8 ? "23px" : undefined }}
      onFocus={(e) => e.target.select()}
      onChange={(e) => A(e.target.value)}
      placeholder="0.00"
    />
  );
  const err = error && <p role="alert">{error}</p>;
  return (
    <>
      <header>
        <Logo />
        <nav>
          {nav.map(([label, Icon]) => (
            <button
              key={label}
              className={tab === label ? "on" : ""}
              onClick={() => {
                T(label);
                E("");
              }}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>
        <aside>
          <a href="/docs">
            <BookOpen size={17} />
            Docs
          </a>
          <button
            className="connect"
            onClick={() => open(source ? "My wallet" : "Connect wallet")}
          >
            <Wallet size={17} />
            {source ? short(source) : "Connect wallet"}
          </button>
        </aside>
      </header>
      <main>
        <section>
          <div className="head">
            <h1>
              {tab === "Send"
                ? "Send payment"
                : tab === "Receive"
                  ? "Request payment"
                  : "Activity"}
            </h1>
            {tab === "Send" && (
              <button
                className="icon"
                aria-label="Payment settings"
                onClick={() => open("Payment settings")}
              >
                <SlidersHorizontal size={19} />
              </button>
            )}
          </div>
          {tab === "Send" ? (
            <>
              <div className="ticket">
                <div className="labels">
                  <span>{source ? "Available" : "Example balances"}</span>
                  <span>Recipient receives</span>
                </div>
                <div className="diagram">
                  <div className="tokens">
                    {rows.length ? (
                      rows.map((b) => (
                        <div className="token" key={b.coin}>
                          <Token coin={b.coin} />
                          <b>{b.coin}</b>
                          <span title={b.available}>
                            {source ? trim(b.available) : b.available}
                          </span>
                        </div>
                      ))
                    ) : (
                      <small>No available funds</small>
                    )}
                  </div>
                  <Flow count={rows.length || 1} />
                  <div className="output">
                    {amountInput}
                    {assetSelect}
                  </div>
                </div>
                {source && (
                  <div className="tools">
                    <button onClick={() => open("Payment settings")}>
                      Edit funding
                    </button>
                    <button
                      disabled={!!busy}
                      onClick={() =>
                        run("Checking capacity", async () =>
                          R((await api("capacity", intent())).indicative),
                        )
                      }
                    >
                      {capacity
                        ? "Indicative only · " + trim(capacity) + " " + coin
                        : "Estimate capacity"}
                    </button>
                  </div>
                )}
              </div>
              <div className="line">
                <label htmlFor="recipient">Recipient address</label>
                <button
                  onClick={() => {
                    O(!memoOpen);
                    H("");
                    Y("text");
                  }}
                >
                  {memoOpen ? <X size={15} /> : <Plus size={15} />}
                  {memoOpen ? "Remove" : "Add"} memo
                </button>
              </div>
              <div className="field">
                <input
                  id="recipient"
                  autoComplete="off"
                  spellCheck={false}
                  value={destination}
                  placeholder="Stellar address (G… or M…)"
                  onChange={(e) => D(e.target.value.trim())}
                />
                <button
                  aria-label="Paste address"
                  onClick={() =>
                    run("Pasting", async () =>
                      D((await navigator.clipboard.readText()).trim()),
                    )
                  }
                >
                  <Clipboard size={18} />
                </button>
              </div>
              {memoOpen && (
                <div className="field extra">
                  <input
                    placeholder="Enter memo"
                    aria-label="Memo"
                    value={memo}
                    onChange={(e) => H(e.target.value)}
                  />
                  <select
                    value={memoType}
                    onChange={(e) => Y(e.target.value)}
                    aria-label="Memo type"
                  >
                    <option value="text">Text</option>
                    <option value="id">ID</option>
                  </select>
                </div>
              )}
              <p className="hint">
                {mode === "direct"
                  ? "Multiple transfers · Only for compatible personal wallets."
                  : "Sending to an exchange? Check if a memo is required."}
              </p>
              {pending ? (
                <button
                  className="primary"
                  onClick={() => open("Payment status")}
                >
                  View pending payment
                </button>
              ) : source ? (
                <button
                  className="primary"
                  disabled={!!busy}
                  onClick={() => run("Finding routes", review)}
                >
                  {busy || "Review payment"}
                  <ArrowRight size={19} />
                </button>
              ) : (
                connectBtn
              )}
            </>
          ) : tab === "Receive" ? (
            <div className="stack">
              {source ? (
                <>
                  <div className="request">
                    {amountInput}
                    {assetSelect}
                  </div>
                  {input.safeParse({
                    source:
                      "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
                    destination: source,
                    receiveAmount: amount,
                    receiveAsset: coin,
                  }).success &&
                  balances.some((b) => b.coin === coin && b.enabled) ? (
                    <>
                      <QRCodeSVG value={address} size={188} />
                      <code>{source}</code>
                      <button className="primary" onClick={() => copy(address)}>
                        {copied ? <Check /> : <Copy />}Copy payment link
                      </button>
                    </>
                  ) : (
                    <p>
                      Enter a valid amount and enable the asset in your wallet.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p>
                    Connect a Stellar wallet to create a payment link and QR
                    code.
                  </p>
                  {connectBtn}
                </>
              )}
            </div>
          ) : (
            <div className="stack">
              <p>Recent payments saved on this device.</p>
              {history.length ? (
                history.map((h) => (
                  <a
                    className="option"
                    key={h}
                    rel="noreferrer"
                    target="_blank"
                    href={"https://stellar.expert/explorer/public/tx/" + h}
                  >
                    {short(h)}
                    <ArrowUpRight />
                  </a>
                ))
              ) : (
                <p>No payments yet.</p>
              )}
            </div>
          )}
          {!modal && err}
        </section>
        <footer>
          <span>
            <i />
            Stellar mainnet
          </span>
          <span>
            <ShieldCheck size={16} />
            Non-custodial
          </span>
        </footer>
      </main>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else open("");
        }}
      >
        <div className="head">
          <h2>{modal}</h2>
          <button
            className="icon"
            aria-label="Close"
            disabled={!!busy}
            onClick={() => open("")}
          >
            <X size={18} />
          </button>
        </div>
        <div className="stack">
          {modal === "Connect wallet" && (
            <>
              <p>
                Choose your Stellar mainnet wallet. Your keys stay in your
                wallet.
              </p>
              {names.map((name) => (
                <button
                  key={name}
                  className="option"
                  disabled={!!busy}
                  onClick={() =>
                    run("Connecting", async () => {
                      const c = await connect(name);
                      await refresh(c.address);
                      W(c);
                      open("");
                    })
                  }
                >
                  {name}
                  <ArrowRight size={18} />
                </button>
              ))}
            </>
          )}
          {modal === "My wallet" && (
            <>
              <code>{source}</code>
              <button className="option" onClick={() => copy(source)}>
                {copied ? "Copied" : "Copy address"}
                <Copy size={17} />
              </button>
              <button
                className="option"
                onClick={() =>
                  run("Refreshing", async () => {
                    await refresh(source);
                    open("");
                  })
                }
              >
                Refresh balances
                <RefreshCw size={17} />
              </button>
              <button
                className="option"
                onClick={() => {
                  W(undefined);
                  F([]);
                  Q(undefined);
                  open("");
                }}
              >
                Disconnect
              </button>
            </>
          )}
          {modal === "Payment settings" && (
            <>
              <p>
                Choose funding assets and the minimum to keep in each, in
                addition to Stellar reserves.
              </p>
              {coins.map((c) => (
                <label key={c} className="fund">
                  <input
                    type="checkbox"
                    checked={!exclude.includes(c)}
                    onChange={(e) =>
                      U(
                        e.target.checked
                          ? exclude.filter((x) => x !== c)
                          : [...exclude, c],
                      )
                    }
                  />
                  <Token coin={c} />
                  {c}
                  <input
                    aria-label={"Keep " + c}
                    inputMode="decimal"
                    placeholder="Keep 0"
                    value={protect[c] || ""}
                    onChange={(e) => {
                      const next = { ...protect };
                      if (e.target.value) next[c] = e.target.value;
                      else delete next[c];
                      P(next);
                    }}
                  />
                </label>
              ))}
              <label className="option">
                Max slippage
                <select value={bps} onChange={(e) => L(+e.target.value)}>
                  {[0, 10, 25, 50, 75].map((n) => (
                    <option key={n} value={n}>
                      {n / 100}%
                    </option>
                  ))}
                </select>
              </label>
              <label className="option">
                Delivery
                <select value={mode} onChange={(e) => G(e.target.value)}>
                  <option value="single">One payment</option>
                  <option value="direct">Multiple transfers</option>
                </select>
              </label>
              {mode === "direct" && (
                <p>
                  Checkouts and exchanges may credit only one part. Use this
                  only for personal transfers.
                </p>
              )}
              <button className="primary" onClick={() => open("")}>
                Done
              </button>
            </>
          )}
          {modal === "Review payment" && quote && (
            <>
              <code>{quote.intent.destination}</code>
              {quote.intent.memo && (
                <b>
                  Memo ({quote.intent.memoType}) · {quote.intent.memo}
                </b>
              )}
              <b>You send</b>
              {quote.plan.legs.map((l) => (
                <div className="review" key={l.coin}>
                  <Token coin={l.coin} />
                  <span>
                    {trim(l.estimate)} {l.coin}
                    <small>
                      {l.path.length ? "via " + l.path.join(" → ") : ""}
                    </small>
                  </span>
                  <span>
                    Max {trim(l.cap)} {l.coin}
                  </span>
                </div>
              ))}
              <b>
                Recipient receives {quote.intent.receiveAmount}{" "}
                {quote.intent.receiveAsset}
              </b>
              <p>
                {mode === "single" ? "One payment" : "Multiple transfers"} · Fee
                limit {trim(fmt(BigInt(quote.plan.fee)))} XLM ·{" "}
                {Math.max(0, remaining)}s left
              </p>
              <button
                className="primary"
                disabled={!!busy}
                onClick={() =>
                  remaining < 5
                    ? run("Refreshing", review)
                    : run("Checking payment", pay)
                }
              >
                {busy || (remaining < 5 ? "Refresh quote" : "Sign and send")}
              </button>
            </>
          )}
          {modal === "Payment status" && status && (
            <>
              <h2>{status.status}</h2>
              {pending && (
                <p>
                  Checking Stellar. Do not resend while this payment is
                  unresolved.
                </p>
              )}
              {status.receipt && (
                <>
                  <p>
                    Ledger {status.receipt.ledger} · Fee{" "}
                    {trim(fmt(BigInt(status.receipt.fee)))} XLM
                  </p>
                  {status.receipt.operations.map((o) => (
                    <p key={o.id}>
                      {trim(o.debit)} {o.asset} → {trim(o.credit)} {o.output} ·{" "}
                      {short(o.destination)}
                    </p>
                  ))}
                </>
              )}
              <a
                className="option"
                href={
                  "https://stellar.expert/explorer/public/tx/" + status.hash
                }
                target="_blank"
                rel="noreferrer"
              >
                View transaction
                <ArrowUpRight />
              </a>
            </>
          )}
          {busy && modal !== "Review payment" && <p role="status">{busy}…</p>}
          {err}
        </div>
      </dialog>
    </>
  );
}
