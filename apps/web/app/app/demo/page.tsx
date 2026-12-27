"use client";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  RotateCcw,
  RefreshCw,
} from "lucide-react";
import { coins, type Coin, type Leg } from "@fuse/core";
import { Logo, Token } from "../../ui";
import { api } from "../../api";
import "./demo.css";

const initial = { USDC: "8", XLM: "50", EURC: "4", PYUSD: "4" };
type Request = {
  balances: Record<Coin, string>;
  receiveAmount: string;
  receiveAsset: Coin;
};
type Preview = Omit<Request, "balances"> & {
  legs: Leg[];
  feeXLM: string;
  ledger: number;
  expires: number;
  simulation: true;
};
const defaults: Request = {
  balances: initial,
  receiveAmount: "20",
  receiveAsset: "USDC",
};
const trim = (s: string) => s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
const valid = (s: string) => /^(0|[1-9]\d{0,5})(\.\d{1,7})?$/.test(s);
export default function Demo() {
  const [draft, setDraft] = useState(defaults);
  const [request, setRequest] = useState<Request | null>(defaults);
  const [result, setResult] = useState<Preview>();
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  function edit(next: Request, run = false) {
    setDraft(next);
    setResult(undefined);
    setError("");
    setRequest(run ? { ...next } : null);
  }
  useEffect(() => {
    if (!request) return;
    if (
      !valid(request.receiveAmount) ||
      !/[1-9]/.test(request.receiveAmount) ||
      !Object.values(request.balances).every(valid)
    ) {
      setError(
        "Use up to six digits and seven decimal places. Enter a positive payment and a balance for each token, including zero.",
      );
      return;
    }
    let current = true;
    api("demo", request)
      .then((q: Preview) => {
        if (!current) return;
        if (
          !q.simulation ||
          q.receiveAsset !== request.receiveAsset ||
          q.receiveAmount !== request.receiveAmount
        )
          throw Error("Unexpected preview. Try again.");
        setSeconds(Math.max(0, q.expires - Math.floor(Date.now() / 1000)));
        setResult(q);
      })
      .catch((e) => {
        if (current)
          setError(
            e.name === "TimeoutError" ||
              e instanceof TypeError ||
              e.message.startsWith("Service unavailable")
              ? "Live quotes are unavailable. Try again shortly."
              : e.message,
          );
      });
    return () => {
      current = false;
    };
  }, [request]);
  useEffect(() => {
    if (!result) return;
    const timer = setInterval(
      () =>
        setSeconds(Math.max(0, result.expires - Math.floor(Date.now() / 1000))),
      1000,
    );
    return () => clearInterval(timer);
  }, [result]);
  const busy = !!request && !result && !error;
  const swaps = result?.legs.filter(
    (l) => l.coin !== result.receiveAsset,
  ).length;
  return (
    <>
      <header className="demo-header">
        <Logo />
        <a href="/app">
          <ArrowLeft size={16} />
          Back to app
        </a>
      </header>
      <main className="demo">
        <div className="demo-title">
          <span>Interactive demo</span>
          <h1>Pay with multiple balances</h1>
          <p>
            Edit the simulated balances and see what Fuse could send using
            Stellar mainnet liquidity. No wallet or funds needed.
          </p>
        </div>
        <div className="demo-grid">
          <section>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy) edit(draft, true);
              }}
            >
              <div className="head">
                <h2>Simulated balances</h2>
                <button type="button" onClick={() => edit(defaults, true)}>
                  <RotateCcw size={14} />
                  Reset
                </button>
              </div>
              <div className="demo-funds">
                {coins.map((c) => (
                  <label key={c}>
                    <span>
                      <Token coin={c} />
                      {c}
                    </span>
                    <input
                      inputMode="decimal"
                      aria-label={c + " balance"}
                      maxLength={14}
                      value={draft.balances[c]}
                      onChange={(e) =>
                        edit({
                          ...draft,
                          balances: { ...draft.balances, [c]: e.target.value },
                        })
                      }
                    />
                  </label>
                ))}
              </div>
              <label className="demo-label" htmlFor="demo-amount">
                Recipient receives
              </label>
              <div className="demo-amount">
                <input
                  id="demo-amount"
                  inputMode="decimal"
                  value={draft.receiveAmount}
                  placeholder="0.00"
                  maxLength={14}
                  onChange={(e) =>
                    edit({ ...draft, receiveAmount: e.target.value })
                  }
                />
                <label className="asset">
                  <Token coin={draft.receiveAsset} />
                  {draft.receiveAsset}
                  <ChevronDown size={14} />
                  <select
                    aria-label="Receive asset"
                    value={draft.receiveAsset}
                    onChange={(e) =>
                      edit(
                        { ...draft, receiveAsset: e.target.value as Coin },
                        true,
                      )
                    }
                  >
                    {coins.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="demo-presets">
                {["5", "10", "15", "20"].map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={v === draft.receiveAmount}
                    onClick={() => edit({ ...draft, receiveAmount: v }, true)}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <button className="primary" disabled={busy}>
                {busy
                  ? "Finding routes…"
                  : result
                    ? "Refresh quote"
                    : "Preview route"}
                {result ? <RefreshCw size={17} /> : <ArrowRight size={18} />}
              </button>
              <p className="demo-note">
                Balances are spendable amounts after reserves. All four assets
                are enabled for both accounts.
              </p>
            </form>
          </section>
          <section className="demo-results" aria-live="polite" aria-busy={busy}>
            <div className="head">
              <h2>Payment preview</h2>
              {result && (
                <small>{seconds ? seconds + "s left" : "Expired"}</small>
              )}
            </div>
            {error ? (
              <p role="alert">{error}</p>
            ) : !result ? (
              <p className="demo-empty">
                {busy
                  ? "Checking Stellar mainnet liquidity…"
                  : "Preview the route to see which balances Fuse would use."}
              </p>
            ) : (
              <>
                <div className="demo-total">
                  <span>Recipient gets</span>
                  <strong>
                    {trim(result.receiveAmount)} {result.receiveAsset}
                  </strong>
                  <span>
                    {swaps === 0
                      ? "No swaps needed"
                      : swaps + " swap" + (swaps === 1 ? "" : "s")}{" "}
                    · One Stellar payment
                  </span>
                </div>
                <div className="demo-columns">
                  <span>Estimated spend</span>
                  <span>Contributes</span>
                </div>
                {result.legs.map((l) => (
                  <div key={l.coin} className="demo-leg">
                    <Token coin={l.coin} />
                    <div>
                      <b>
                        {trim(l.estimate)} {l.coin}
                      </b>
                      <small>
                        {l.coin === result.receiveAsset
                          ? "Already held"
                          : "Max " + trim(l.cap) + " " + l.coin}
                      </small>
                      {l.path.length > 0 && (
                        <small>via {l.path.join(" → ")}</small>
                      )}
                    </div>
                    <b>
                      {trim(l.output)} {result.receiveAsset}
                    </b>
                  </div>
                ))}
                <p className="demo-note">
                  Fee limit {trim(result.feeXLM)} XLM · Ledger {result.ledger}
                </p>
                <p className="demo-note">
                  {seconds
                    ? "This preview doesn’t reserve liquidity or send funds."
                    : "Quote expired. Refresh to check current liquidity."}
                </p>
              </>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
