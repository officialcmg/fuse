// A disposable four-leg payment for isolated browser extension tests.
// Always use an unfunded synthetic sender. Never relay this fixture.
export function extensionPlan(source, destination, mode) {
  const quoted = Math.floor(Date.now() / 1000);
  return {
    intent: {
      source,
      destination,
      receiveAmount: "20",
      receiveAsset: "USDC",
      mode,
      memo: mode === "single" ? "4321" : "FUSE 123",
      memoType: mode === "single" ? "id" : "text",
      protect: {},
      exclude: [],
      maxSlippageBps: 75,
    },
    legs: [
      {
        coin: "USDC",
        estimate: "8",
        cap: "8",
        output: "8",
        path: [],
        bps: 0,
      },
      {
        coin: "XLM",
        estimate: "20",
        cap: "20.15",
        output: "6",
        path: [],
        bps: 75,
      },
      {
        coin: "EURC",
        estimate: "3",
        cap: "3.009",
        output: "3",
        path: [],
        bps: 30,
      },
      {
        coin: "PYUSD",
        estimate: "3",
        cap: "3.003",
        output: "3",
        path: [],
        bps: 10,
      },
    ],
    fee: "4000",
    sequence: "5",
    expires: quoted + 75,
    quoted,
    ledger: 1,
  };
}
