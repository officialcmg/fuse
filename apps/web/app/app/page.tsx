"use client";
import { useState, useEffect, useRef } from "react";
import {
  ArrowUpRight,
  ArrowDownLeft,
  History,
  Info,
  ChevronDown,
  Wallet,
  BookOpen,
  Copy,
  SlidersHorizontal,
  Pencil,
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
  defaultXlmBuffer,
  withMaxBuffer,
  xlmBuffer,
  wallet as publicAddress,
  issuers,
  coins,
  scale,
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
import { connect, sign, names, type Connected } from "../wallet";
import { Logo, Token, Flow } from "../ui";

import { api, ApiError } from "../api";
const short = (s: string) => s.slice(0, 6) + "…" + s.slice(-5);
const trim = (s: string) => s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
type Reserve = {
  total: string;
  account: string;
  trustlines: Coin[];
  other: string;
  sponsoring: string;
  sponsored: string;
  sellingLiabilities: string;
};
function xlm(value: string) {
  const [whole, fraction = ""] = trim(value).split(".");
  return whole + "." + fraction.padEnd(2, "0") + " XLM";
}
type Balance = {
  balance: string;
  coin: Coin;
  available: string;
  enabled: boolean;
};
function estimatedUSD(
  rows: Balance[],
  prices: Record<Coin, string> | undefined,
  protect: Partial<Record<Coin, string>>,
) {
  if (!prices || !rows.length) return null;
  try {
    let value = 0n;
    for (const { coin, available } of rows) {
      const price = units(prices[coin]);
      if (!price) return null;
      const amount = units(available) - units(protect[coin] || "0");
      if (amount > 0n) value += amount * price;
    }
    const cents = (value * 100n + scale ** 2n / 2n) / scale ** 2n;
    if (value && !cents) return "<$0.01";
    return (
      "≈$" +
      (cents / 100n).toLocaleString("en-US") +
      "." +
      String(cents % 100n).padStart(2, "0")
    );
  } catch {
    // A partially typed protected amount or missing price has no reliable total.
    return null;
  }
}
type Quote = {
  maximum?: boolean;
  previousAmount?: string;
  id: string;
  hash: string;
  plan: Plan;
  intent: Intent;
};
type Status = {
  hash: string;
  status: string;
  receipt?: {
    error?: string;
    ledger: number;
    fee: string;
    debits?: { coin: Coin; amount: string; estimate: string; cap: string }[];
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
const walletKey = "fuse.mainnet.wallet";
const historyKey = (address: string) => "fuse.transactions." + address;
const activeKey = (address: string) => "fuse.unresolved." + address;
function stored(address: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(historyKey(address)) || "[]").filter(
      (s: string) => /^[0-9a-f]{64}$/.test(s),
    );
  } catch {
    return [];
  }
}
async function waitForWallet<T>(action: Promise<T>, ms = 35000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      action,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Error(
                "Wallet timed out. Check the extension is installed and unlocked, then try again.",
              ),
            ),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export default function Home() {
  const [tab, setTab] = useState("Send"),
    [modal, setModal] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [errorCode, setErrorCode] = useState<ApiError["code"]>(),
    [connected, setConnected] = useState<Connected>(),
    [balances, setBalances] = useState<Balance[]>([]),
    [amount, setAmount] = useState("20.00"),
    [coin, setCoin] = useState<Coin>("USDC"),
    [destination, setDestination] = useState(""),
    [memo, setMemo] = useState(""),
    [memoType, setMemoType] = useState("text"),
    [memoOpen, setMemoOpen] = useState(false),
    [mode, setMode] = useState("single"),
    [exclude, setExclude] = useState<Coin[]>([]),
    [protect, setProtect] = useState<Partial<Record<Coin, string>>>({}),
    [bps, setBps] = useState(75),
    [quote, setQuote] = useState<Quote>(),
    [clock, setClock] = useState(0),
    [status, setStatus] = useState<Status>(),
    [history, setHistory] = useState<string[]>([]),
    [copied, setCopied] = useState(false),
    [reserve, setDetails] = useState<Reserve>(),
    [baseReserve, setReserve] = useState(""),
    [buffer, setBuffer] = useState(defaultXlmBuffer),
    [useMax, setUseMax] = useState(false),
    [restored, setRestored] = useState(false);
  const retry = useRef<{
    hash: string;
    id: string;
    xdr: string;
    until: number;
    next: number;
    left: number;
  } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const source = connected?.address || "";
  const self = !!source && destination === source;
  const [prices, setPrices] = useState<Record<Coin, string>>();
  useEffect(() => {
    if (!source || tab !== "Send") return;
    let cancelled = false;
    async function update() {
      const data = await api("prices").catch(() => undefined);
      if (!cancelled) setPrices(data?.usd);
    }
    void update();
    const timer = setInterval(update, 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
      setPrices(undefined);
    };
  }, [source, tab, balances]);
  const remaining = quote ? quote.plan.expires - clock : 0;
  const pending = status && !terminal(status.status);
  const [notice, setNotice] = useState("");
  const [checkAgain, recheck] = useState(0);
  const activeWallet = useRef("");
  const revision = useRef(0);

  function switchWallet(wallet?: Connected) {
    const address = wallet?.address ?? "";
    const saved = address && localStorage.getItem(activeKey(address));
    if (saved && !/^[0-9a-f]{64}$/.test(saved))
      throw Error(
        "Invalid recovery hash. Check your wallet activity before continuing.",
      );
    if (wallet)
      sessionStorage.setItem(
        walletKey,
        JSON.stringify({ name: wallet.name, address }),
      );
    else sessionStorage.removeItem(walletKey);
    setRestored(false);
    activeWallet.current = address;
    retry.current = null;
    if (self && address !== source) setDestination("");
    setConnected(wallet);
    recheck(0);
    setNotice("");
    setHistory(address ? stored(address) : []);
    setStatus(
      saved && /^[0-9a-f]{64}$/.test(saved)
        ? { hash: saved, status: "recovering" }
        : undefined,
    );
  }
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.has("to")) setDestination(q.get("to") || "");
    if (coins.includes(q.get("asset") as Coin)) setCoin(q.get("asset") as Coin);
    if (q.has("amount")) setAmount(q.get("amount") || "");
    // Restore the public selection without triggering a provider consent popup.
    // A restored address is not proof of access. Verify the signer before relay.
    const raw = sessionStorage.getItem(walletKey);
    if (!raw || activeWallet.current) return;
    try {
      const { address, name } = JSON.parse(raw);
      if (!names.includes(name) || !publicAddress.safeParse(address).success) {
        sessionStorage.removeItem(walletKey);
        return;
      }
      switchWallet({ address, name });
      setRestored(true);
      refresh(address).catch(() => {
        if (activeWallet.current === address)
          setError("Could not load balances. Open My wallet to refresh.");
      });
    } catch {
      sessionStorage.removeItem(walletKey);
      setError("Could not restore your wallet. Reconnect to continue.");
    }
  }, []);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  useEffect(() => {
    if (!quote) return;
    const timer = setInterval(
      () => setClock(Math.floor(Date.now() / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [quote]);
  useEffect(() => {
    if (!source || !status) return;
    const { hash } = status;
    if (!pending) {
      retry.current = null;
      if (localStorage.getItem(activeKey(source)) === hash)
        localStorage.removeItem(activeKey(source));
      if (!status.receipt?.error) return;
    }
    let checking = false,
      cancelled = false;
    const stopped = () => cancelled || activeWallet.current !== source;
    async function poll() {
      if (checking || stopped()) return;
      checking = true;
      try {
        let result: Status = await api("status/" + hash);
        if (stopped()) return;
        check(result.hash === hash, "Unexpected transaction hash.");
        const saved = retry.current;
        if (
          saved &&
          saved.hash === hash &&
          saved.left > 0 &&
          (result.status === "built" || result.status === "unknown") &&
          Date.now() >= saved.next &&
          Date.now() < saved.until
        ) {
          saved.next = Date.now() + 15000;
          saved.left--;
          result = await api("submit", {
            id: saved.id,
            xdr: saved.xdr,
            retry: true,
          });
          if (stopped()) return;
          check(result.hash === hash, "Unexpected transaction hash.");
        }
        if (saved && Date.now() >= saved.until) retry.current = null;
        if (terminal(result.status)) {
          if (pending || !result.receipt?.error) {
            setNotice("");
            setStatus((current) =>
              current?.hash === hash &&
              (!terminal(current.status) || current.receipt?.error)
                ? result
                : current,
            );
            if (pending) refresh(source).catch(() => {});
          }
        } else if (!retry.current || retry.current.left === 0) {
          setNotice(
            "Automatic relay is unavailable. Check the transaction link while Fuse continues to verify settlement or expiry.",
          );
        } else setNotice("");
      } catch (e) {
        if (!stopped())
          setNotice(
            (e instanceof Error ? e.message : "Status unavailable.") +
              " Check again or view the transaction on Stellar.",
          );
      } finally {
        checking = false;
      }
    }
    const timer = setInterval(poll, 4500);
    if (status.status === "recovering" || checkAgain > 0) void poll();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [status, source, checkAgain, pending]);
  useEffect(() => {
    revision.current++;
  }, [
    coin,
    amount,
    destination,
    source,
    mode,
    protect,
    exclude,
    buffer,
    bps,
    memo,
    memoType,
    tab,
  ]);
  useEffect(() => {
    setUseMax(false);
  }, [coin, destination, source, memo, memoType]);
  function open(m: string) {
    setError("");
    setModal(m);
  }
  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setError("");
    setErrorCode(undefined);
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError) setErrorCode(e.code);
      setError(
        e instanceof Error
          ? e.message
          : "Wallet unavailable or request declined.",
      );
    } finally {
      setBusy("");
    }
  }
  async function refresh(address: string, connecting = false) {
    const data = await api("balances/" + address);
    if (!connecting && activeWallet.current !== address) return [];
    setDetails(data.reserve);
    setReserve(data.baseReserve);
    setBalances(data.balances);
    return data.balances as Balance[];
  }
  function intent(value = amount) {
    const parsed = input.safeParse({
      source,
      destination,
      receiveAsset: coin,
      receiveAmount: value,
      memo,
      memoType,
      mode: self ? "single" : mode,
      protect,
      exclude: self ? exclude.filter((c) => c !== coin) : exclude,
      maxSlippageBps: bps,
    });
    if (!parsed.success)
      throw Error(parsed.error.issues[0]?.message || "Check payment details.");
    return parsed.data;
  }
  async function fillMax() {
    if (!destination)
      throw Error(
        "Enter a recipient address or choose Send to my wallet first.",
      );
    return requestPlan(intent("0.0000001"), true, true);
  }
  async function review() {
    const i = intent();
    if (
      (self || i.mode === "single") &&
      coin !== "XLM" &&
      balances.length &&
      !balances.some((b) => b.coin === coin && b.enabled)
    ) {
      open("Enable " + coin);
      return;
    }
    return requestPlan(i, useMax);
  }
  async function requestPlan(i: Intent, maximum = false, fillOnly = false) {
    const version = revision.current;
    const { receiveAmount: _amount, ...settings } = i;
    const keep = buffer.trim() || defaultXlmBuffer;
    if (maximum)
      check(
        xlmBuffer.safeParse(keep).success,
        "Enter a valid Max buffer in XLM with up to seven decimal places.",
      );
    const q = maximum
      ? await api("quotes/max", { ...settings, xlmBuffer: keep })
      : await api("quotes", i);
    if (maximum)
      i = withMaxBuffer(
        input.parse({
          ...settings,
          receiveAmount: q.plan.intent.receiveAmount,
        }),
        keep,
      );
    validate(q.plan, i);
    const latest = await api("balances/" + source);
    if (self)
      check(
        latest.balances.find((b: Balance) => b.coin === i.receiveAsset)
          ?.balance === q.plan.startingBalance,
        "Your starting balance changed. Request a new quote.",
      );
    const native = latest.balances.find((b: Balance) => b.coin === "XLM");
    check(
      native &&
        units(native.available) >=
          BigInt(q.plan.fee) + units(i.protect.XLM || "0"),
      "Insufficient XLM for network fees.",
    );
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
    if (version !== revision.current || activeWallet.current !== source)
      throw Error("Payment details changed. Request a new quote.");
    if (maximum) {
      setAmount(trim(i.receiveAmount));
      setUseMax(true);
    }
    setClock(Math.floor(Date.now() / 1000));
    setReserve(latest.baseReserve);
    setDetails(latest.reserve);
    setBalances(latest.balances);
    if (fillOnly) return;
    const previousAmount =
      maximum && units(amount) !== units(i.receiveAmount) ? amount : undefined;
    setQuote({ ...q, intent: i, maximum, previousAmount });
    open("Review payment");
  }
  async function pay() {
    if (!quote || !connected) return;
    check(
      !pending && !localStorage.getItem(activeKey(source)),
      "Check the previous payment before signing.",
    );
    const { plan, intent, id, hash } = quote;
    let xdr: string;
    try {
      xdr = (await api("build", { id })).xdr;
    } catch (e) {
      if (
        quote.maximum &&
        e instanceof ApiError &&
        [
          "ROUTE_CHANGED",
          "QUOTE_EXPIRED",
          "BALANCE_CHANGED",
          "FEE_CHANGED",
          "SEQUENCE_CHANGED",
          "PRICE_LIMIT",
          "SPEND_LIMIT",
        ].includes(e.code ?? "")
      ) {
        setBusy("Updating maximum");
        await requestPlan(intent, true);
        setError(
          "The previous quote changed. Review the updated amounts before signing.",
        );
        return;
      }
      throw e;
    }
    check(
      hex(verify(xdr, plan, intent).hash()) === hash,
      "Transaction changed.",
    );
    setBusy(
      ["MetaMask", "Hana"].includes(connected.name)
        ? `Check ${connected.name} for approval`
        : "Approve in wallet",
    );
    const signed = await waitForWallet(
      sign(connected, xdr),
      Math.max(1000, plan.expires * 1000 - Date.now()),
    );
    check(
      hex(verify(signed, plan, intent, true).hash()) === hash,
      "Signature mismatch.",
    );
    check(
      activeWallet.current === source &&
        !localStorage.getItem(activeKey(source)),
      "Check the previous payment before sending.",
    );
    setRestored(false);
    setUseMax(false);
    const list = [hash, ...stored(source).filter((h) => h !== hash)].slice(
      0,
      25,
    );
    localStorage.setItem(historyKey(source), JSON.stringify(list));
    localStorage.setItem(activeKey(source), hash);
    setNotice("");
    setHistory(list);
    retry.current = {
      hash,
      id,
      xdr: signed,
      until: plan.expires * 1000 - 5000,
      next: Date.now() + 15000,
      left: 2,
    };
    setStatus({ hash, status: "pending" });
    open("Payment status");
    setBusy("Confirming");
    // Polling can finish before the original POST returns.
    const accept = (result: Status) =>
      setStatus((current) =>
        current?.hash === hash && !terminal(current.status) ? result : current,
      );
    try {
      const result = await api("submit", { id, xdr: signed });
      check(result.hash === hash, "Unexpected transaction hash.");
      accept(result);
    } catch {
      accept({ hash, status: "unknown" });
    }
    await refresh(source).catch(() => {});
  }
  const existing = balances.find((b) => b.coin === coin && b.enabled)?.balance;
  const native = balances.find((b) => b.coin === "XLM");
  // Final targets use the full balance. Funding rows always show spendable units.
  const active = balances.filter(
    (b) =>
      b.enabled &&
      units(b.available) > 0n &&
      ((self && b.coin === coin) || !exclude.includes(b.coin)),
  );
  const usd = estimatedUSD(active, prices, protect);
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
        onChange={(e) => setCoin(e.target.value as Coin)}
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
    "https://fuse.chrismg.dev/app?to=" +
    source +
    "&asset=" +
    coin +
    "&amount=" +
    encodeURIComponent(amount);
  function copy(v: string) {
    run("Copying", async () => {
      await navigator.clipboard.writeText(v);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }
  const amountInput = (
    <input
      id="payment-amount"
      className="amount"
      aria-label="Amount"
      inputMode="decimal"
      value={amount}
      style={{
        fontSize:
          amount.length > 8
            ? tab === "Send"
              ? "clamp(12px, " + 145 / amount.length + "cqi, 23px)"
              : "23px"
            : undefined,
      }}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setUseMax(false);
        setAmount(e.target.value);
      }}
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
                setTab(label);
                setError("");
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
              <div className="line demo-entry">
                <a href="/app/demo">
                  Try demo <ArrowUpRight size={15} />
                </a>
                <button
                  className="icon"
                  aria-label="Payment settings"
                  onClick={() => open("Payment settings")}
                >
                  <SlidersHorizontal size={19} />
                </button>
              </div>
            )}
          </div>
          {tab === "Send" ? (
            <>
              <div className="ticket">
                <div className="labels">
                  <span>
                    {source
                      ? usd
                        ? `Available (${usd})`
                        : "Available"
                      : "Example balances"}
                  </span>
                  <label htmlFor="payment-amount">
                    {self ? "Final balance" : "Recipient receives"}
                  </label>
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
                    <label
                      className="destination-amount"
                      data-long={amount.length > 8}
                    >
                      <Pencil aria-hidden size={16} />
                      {amountInput}
                    </label>
                    <div className="asset-actions">
                      {source && (
                        <button
                          className="max-amount"
                          aria-pressed={useMax}
                          type="button"
                          disabled={!!busy || !!pending}
                          onClick={() => run("Finding maximum", fillMax)}
                        >
                          Max
                        </button>
                      )}
                      {assetSelect}
                    </div>
                  </div>
                </div>
                {source && (
                  <div className="tools">
                    <button onClick={() => open("Payment settings")}>
                      Edit funding
                    </button>
                    {useMax && <span role="status">Max updates at review</span>}
                  </div>
                )}
                {source && reserve && native && (
                  <button
                    className="reserve-link"
                    aria-haspopup="dialog"
                    onClick={() => setModal("Stellar reserve")}
                  >
                    {xlm(reserve.total)} reserved by Stellar{" "}
                    <Info size={15} aria-hidden />
                  </button>
                )}
              </div>
              {error &&
                (errorCode === "RECIPIENT_ASSET_DISABLED" ||
                  errorCode === "RECIPIENT_CAPACITY") &&
                coin !== "XLM" && (
                  <button
                    className="option"
                    onClick={() => {
                      setCoin("XLM");
                      setAmount("");
                      setError("");
                    }}
                  >
                    Switch to XLM and enter a new amount
                  </button>
                )}
              <div className="line">
                <label htmlFor="recipient">Recipient address</label>
                <button
                  onClick={() => {
                    setMemoOpen(!memoOpen);
                    setMemo("");
                    setMemoType("text");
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
                  onChange={(e) => setDestination(e.target.value.trim())}
                />
                <button
                  aria-label="Paste address"
                  onClick={() =>
                    run("Pasting", async () =>
                      setDestination(
                        (await navigator.clipboard.readText()).trim(),
                      ),
                    )
                  }
                >
                  <Clipboard size={18} />
                </button>
              </div>
              {source && (
                <div className="tools wallet-shortcut">
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => {
                      setDestination(self ? "" : source);
                      setMemo("");
                      setMemoType("text");
                      setMemoOpen(false);
                      setError("");
                    }}
                  >
                    <Wallet size={15} />{" "}
                    {self ? "Use another address" : "Send to my wallet"}
                  </button>
                </div>
              )}
              {memoOpen && (
                <div className="field extra">
                  <input
                    placeholder="Enter memo"
                    aria-label="Memo"
                    value={memo}
                    onChange={(e) => setMemo(e.target.value)}
                  />
                  <select
                    value={memoType}
                    onChange={(e) => setMemoType(e.target.value)}
                    aria-label="Memo type"
                  >
                    <option value="text">Text</option>
                    <option value="id">ID</option>
                  </select>
                </div>
              )}
              <p className="hint">
                {self ? (
                  <>
                    {existing !== undefined && (
                      <>
                        You already have {trim(existing)} {coin}.{" "}
                      </>
                    )}
                    Enter your desired final balance. Fuse converts only the
                    difference.
                    {coin === "XLM" &&
                      " Your target includes reserved XLM. A lower fee can leave you slightly above target."}
                  </>
                ) : mode === "direct" ? (
                  "Multiple transfers · Only for compatible personal wallets."
                ) : (
                  "Sending to an exchange? Check if a memo is required."
                )}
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
              {restored && (
                <p className="hint">
                  Check this saved address against your {connected?.name}{" "}
                  account before sharing it.
                </p>
              )}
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
          {modal === "Stellar reserve" && reserve && native && (
            <>
              <p>
                Stellar requires a minimum XLM balance. This XLM stays in your
                wallet and cannot be spent while reserved.
              </p>
              <dl className="reserve-list">
                <dt>Account minimum</dt>
                <dd>{xlm(reserve.account)}</dd>
                {reserve.trustlines.map((asset) => (
                  <div key={asset}>
                    <dt>{asset} trustline</dt>
                    <dd>{xlm(baseReserve)}</dd>
                  </div>
                ))}
                {units(reserve.other) > 0n && (
                  <div>
                    <dt>Other account entries</dt>
                    <dd>{xlm(reserve.other)}</dd>
                  </div>
                )}
                {units(reserve.sponsoring) > 0n && (
                  <div>
                    <dt>You sponsor</dt>
                    <dd>{xlm(reserve.sponsoring)}</dd>
                  </div>
                )}
                {units(reserve.sponsored) > 0n && (
                  <div>
                    <dt>Covered by sponsors</dt>
                    <dd>−{xlm(reserve.sponsored)}</dd>
                  </div>
                )}
                <dt>Total reserved</dt>
                <dd>{xlm(reserve.total)}</dd>
              </dl>
              <dl className="reserve-list">
                <dt>Wallet balance</dt>
                <dd>{xlm(native.balance)}</dd>
                <dt>Stellar reserve</dt>
                <dd>−{xlm(reserve.total)}</dd>
                {units(reserve.sellingLiabilities) > 0n && (
                  <div>
                    <dt>Committed to offers</dt>
                    <dd>−{xlm(reserve.sellingLiabilities)}</dd>
                  </div>
                )}
                <dt>Available XLM</dt>
                <dd>{xlm(native.available)}</dd>
              </dl>
              <small>
                Available XLM is shown before network fees and any extra amount
                you choose to keep. An empty trustline still requires a reserve.
              </small>
            </>
          )}
          {modal === "Enable " + coin && (
            <>
              <p>
                To send one payment, your wallet needs permission to hold {coin}{" "}
                during conversion. This is called a trustline.
              </p>
              <p>
                In {connected?.name}, choose Add asset, find {coin} and match
                this issuer before approving.
              </p>
              <code>{issuers[coin]}</code>
              <button
                className="option"
                onClick={() => copy(issuers[coin] || "")}
              >
                {copied ? "Copied" : "Copy issuer"}
                <Copy size={17} />
              </button>
              <p>
                Your account reserves {trim(baseReserve)} XLM until you remove
                the trustline. A separate network fee applies. Setup sends no
                payment. Avoid editing the same line in another tab.
              </p>
              <button
                className="primary"
                disabled={!!busy}
                onClick={() =>
                  run("Checking trustline", async () => {
                    const current = await refresh(source);
                    check(
                      current.some((b) => b.coin === coin && b.enabled),
                      "Trustline is missing or unauthorized. Check the issuer and refresh.",
                    );
                    await requestPlan(intent(), useMax);
                  })
                }
              >
                Refresh and requote
              </button>
            </>
          )}
          {modal === "Connect wallet" && (
            <>
              <p role="status">
                {busy || "Choose your Stellar mainnet wallet."}
              </p>
              {names.map((name) => (
                <button
                  key={name}
                  className="option wallet-choice"
                  disabled={!!busy}
                  onClick={() =>
                    run(
                      name === "Hana"
                        ? "Open Hana and authorize your account. Open it again to enable Stellar, then reconnect if needed."
                        : name === "MetaMask"
                          ? "Check MetaMask for the connection request."
                          : "Connecting",
                      async () => {
                        const c = await waitForWallet(
                          connect(name),
                          name === "Hana" ? 90000 : undefined,
                        );
                        await refresh(c.address, true);
                        switchWallet(c);
                        open("");
                      },
                    )
                  }
                >
                  {/* Local icons from Wallets Kit and the published extensions. */}
                  <img
                    src={`/wallets/${name.toLowerCase()}.png`}
                    width={34}
                    height={34}
                    alt=""
                  />
                  <span>
                    <span>{name}</span>
                    {name === "Varial" && <small>Formerly Freighter</small>}
                  </span>
                  <ArrowRight size={18} />
                </button>
              ))}
            </>
          )}
          {modal === "My wallet" && (
            <>
              <code>{source}</code>
              {restored && (
                <p>
                  Restored {connected?.name} address for this tab. Your wallet
                  will confirm access when you sign.
                </p>
              )}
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
                  switchWallet();
                  setBalances([]);
                  setDetails(undefined);
                  setQuote(undefined);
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
              {coins
                .filter((c) => !self || c !== coin)
                .map((c) => (
                  <label key={c} className="fund">
                    <input
                      type="checkbox"
                      checked={!exclude.includes(c)}
                      onChange={(e) =>
                        setExclude(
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
                        setProtect(next);
                      }}
                    />
                  </label>
                ))}
              <div>
                <label className="fund">
                  Max buffer (XLM)
                  <input
                    aria-label="Max buffer (XLM)"
                    inputMode="decimal"
                    placeholder={defaultXlmBuffer}
                    value={buffer}
                    onChange={(e) => setBuffer(e.target.value)}
                    onBlur={() => {
                      if (!buffer.trim()) setBuffer(defaultXlmBuffer);
                    }}
                  />
                </label>
                <small className="hint">
                  Max keeps this much XLM available for future fees. The larger
                  of this and Keep XLM applies. Enter 0 to disable the buffer.
                </small>
                {buffer.trim() &&
                  !xlmBuffer.safeParse(buffer.trim()).success && (
                    <p role="alert">
                      Use a nonnegative amount with up to seven decimal places.
                    </p>
                  )}
              </div>
              <label className="option">
                Max slippage
                <select value={bps} onChange={(e) => setBps(+e.target.value)}>
                  {[0, 10, 25, 50, 75].map((n) => (
                    <option key={n} value={n}>
                      {n / 100}%
                    </option>
                  ))}
                </select>
              </label>
              {!self && (
                <label className="option">
                  Delivery
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="single">One payment</option>
                    <option value="direct">Multiple transfers</option>
                  </select>
                </label>
              )}
              {!self && mode === "direct" && (
                <p>
                  Checkouts and exchanges may credit only one part. Use this
                  only for personal transfers.
                </p>
              )}
              <button
                className="primary"
                disabled={
                  !!buffer.trim() && !xlmBuffer.safeParse(buffer.trim()).success
                }
                onClick={() => open("")}
              >
                Done
              </button>
            </>
          )}
          {modal === "Review payment" && quote && (
            <>
              <code>{quote.intent.destination}</code>
              {quote.previousAmount && (
                <strong role="status">
                  Max changed from {quote.previousAmount} to{" "}
                  {trim(quote.intent.receiveAmount)} {quote.intent.receiveAsset}
                  . Check the updated amount before signing.
                </strong>
              )}
              {quote.maximum && (
                <p>
                  Max uses the largest verified route found.{" "}
                  {units(quote.intent.protect.XLM ?? "0") > 0n ? (
                    <>
                      At least {trim(quote.intent.protect.XLM!)} XLM stays
                      available after reserves and fees.
                    </>
                  ) : (
                    <>No XLM is set aside for future fees.</>
                  )}
                </p>
              )}
              {quote.intent.memo && (
                <b>
                  Memo ({quote.intent.memoType}) · {quote.intent.memo}
                </b>
              )}
              {self && (
                <div className="review">
                  <Token coin={coin} />
                  <span>Already in your wallet</span>
                  <span>
                    {trim(quote.plan.startingBalance!)} {coin}
                  </span>
                </div>
              )}
              <b>{self ? "You convert" : "You send"}</b>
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
                {self ? "Final balance" : "Recipient receives"}{" "}
                {quote.intent.receiveAmount} {quote.intent.receiveAsset}
              </b>
              <p>
                {self && (
                  <>
                    Added by swaps ·{" "}
                    {trim(
                      fmt(
                        quote.plan.legs.reduce(
                          (sum, l) => sum + units(l.output),
                          0n,
                        ),
                      ),
                    )}{" "}
                    {coin}
                    {coin === "XLM" && " before the network fee"}
                    <br />
                  </>
                )}
                {self
                  ? "To your connected wallet"
                  : quote.intent.mode === "single"
                    ? "One payment"
                    : "Multiple transfers"}{" "}
                · Fee limit {trim(fmt(BigInt(quote.plan.fee)))} XLM ·{" "}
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
              <h2>{pending ? "Confirming payment" : status.status}</h2>
              {pending && (
                <p>
                  Waiting for Stellar to confirm your payment. Keep this window
                  open. Do not send another payment while we check.
                </p>
              )}
              {status.receipt?.error && (
                <p role="alert">Settlement confirmed. {status.receipt.error}</p>
              )}
              {(notice || status.receipt?.error) && (
                <>
                  {notice && <p role="alert">{notice}</p>}
                  <button
                    className="option"
                    onClick={() => recheck((v) => v + 1)}
                  >
                    Check again
                  </button>
                </>
              )}
              {status.receipt && (
                <>
                  <p>
                    Ledger {status.receipt.ledger} · Fee{" "}
                    {trim(fmt(BigInt(status.receipt.fee)))} XLM
                  </p>
                  {status.receipt.debits?.map((d) => (
                    <p key={d.coin}>
                      Spent {trim(d.amount)} {d.coin} · Estimated{" "}
                      {trim(d.estimate)} · Max {trim(d.cap)}
                    </p>
                  ))}
                  {status.receipt.operations.length > 0 && (
                    <b>Ledger operations</b>
                  )}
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
          {busy && modal !== "Review payment" && modal !== "Connect wallet" && (
            <p role="status">{busy}…</p>
          )}
          {err}
        </div>
      </dialog>
    </>
  );
}
