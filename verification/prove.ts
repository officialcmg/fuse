import { init } from "z3-solver";
import assert from "node:assert/strict";
const { Context } = await init();
const { Int, Solver, If } = new Context("payment");
const [n, bps, balance, reserve, fee, floor, owed, existing, limit, a, b] = [
  "n",
  "bps",
  "balance",
  "reserve",
  "fee",
  "floor",
  "owed",
  "existing",
  "limit",
  "a",
  "b",
].map((x) => Int.const(x));
const numerator = n.mul(bps.add(10000)),
  cap = numerator.div(10000);
const usable = balance.sub(reserve).sub(fee).sub(floor);
async function prove(
  label: string,
  assumptions: ReturnType<typeof n.ge>[],
  claim: ReturnType<typeof n.ge>,
  expected = "unsat",
) {
  // Contradictory assumptions would make any safety claim pass.
  const witness = new Solver();
  witness.add(...assumptions);
  assert.equal(await witness.check(), "sat", label + " has no feasible inputs");
  const solver = new Solver();
  solver.add(...assumptions, claim.not());
  assert.equal(await solver.check(), expected);
  console.log(label, expected);
}
await prove(
  "Strict percentage bound",
  [n.gt(0), bps.ge(0)],
  cap.mul(10000).le(numerator),
);
await prove(
  "Largest safe integer cap",
  [],
  cap.add(1).mul(10000).gt(numerator),
);
await prove("Estimate fits", [n.gt(0), bps.ge(0)], cap.ge(n));
await prove(
  "Reserve and protected amount remain",
  [cap.le(usable), a.le(cap)],
  balance.sub(a).sub(fee).ge(reserve.add(floor)),
);
await prove(
  "Exact output",
  [b.eq(owed.sub(existing).sub(a))],
  existing.add(a).add(b).eq(owed),
);
await prove(
  "Intermediate capacity",
  [a.ge(0), b.ge(0), existing.add(a).add(b).le(limit)],
  existing.add(a).le(limit),
);
await prove(
  "Counterexample if fee omitted",
  [a.eq(balance.sub(reserve)), fee.gt(0)],
  balance.sub(a).sub(fee).ge(reserve),
  "sat",
);

// For each conversion, use the same lower price guard as the router.
// The two inequalities define the integer floor without a symbolic division.
const inputRate = Int.const("inputRate"),
  outputRate = Int.const("outputRate");
const denominator = outputRate.mul(97),
  budgetValue = usable.mul(inputRate).mul(100);
await prove(
  "Accepted leg cannot exceed optimistic funding bound",
  [
    inputRate.gt(0),
    outputRate.gt(0),
    n.gt(0),
    n.le(usable),
    n.mul(inputRate).mul(100).ge(a.mul(denominator)),
    limit.mul(denominator).le(budgetValue),
    limit.add(1).mul(denominator).gt(budgetValue),
  ],
  a.le(limit),
);
await prove(
  "Self XLM target survives any fee up to the bid",
  [fee.ge(0), a.ge(0), a.le(fee), b.eq(owed.sub(existing).add(fee))],
  existing.add(b).sub(a).ge(owed),
);

// XLM input, in stroops. Sponsorship counts are reserve units, not XLM.
const [
  base,
  entries,
  sponsoring,
  sponsored,
  liabilities,
  buffer,
  ops,
  actualFee,
  c,
] = [
  "base",
  "entries",
  "sponsoring",
  "sponsored",
  "liabilities",
  "buffer",
  "ops",
  "actualFee",
  "c",
].map((name) => Int.const(name));
const locked = base.mul(entries.add(2).add(sponsoring).sub(sponsored));
const reserveInputs = [
  base.gt(0),
  entries.ge(0),
  sponsoring.ge(0),
  sponsored.ge(0),
  sponsored.le(entries.add(2)),
  liabilities.ge(0),
];
await prove(
  "Reserve detail reconciles including other entries and sponsorship",
  [...reserveInputs, n.ge(0), n.le(entries)],
  base
    .mul(2)
    .add(n.mul(base))
    .add(entries.sub(n).mul(base))
    .add(sponsoring.mul(base))
    .sub(sponsored.mul(base))
    .eq(locked),
);
const feeBid = fee.mul(ops);
await prove(
  "Max preserves both the buffer and the user floor after actual fees",
  [
    ...reserveInputs,
    fee.ge(0),
    ops.ge(1),
    ops.le(4),
    floor.ge(0),
    buffer.ge(0),
    actualFee.ge(0),
    actualFee.le(feeBid),
    a.ge(0),
    a.le(n),
    n.le(
      balance
        .sub(locked)
        .sub(liabilities)
        .sub(feeBid)
        .sub(If(floor.ge(buffer), floor, buffer)),
    ),
  ],
  balance
    .sub(a)
    .sub(actualFee)
    .sub(locked)
    .sub(liabilities)
    .ge(floor)
    .and(balance.sub(a).sub(actualFee).sub(locked).sub(liabilities).ge(buffer)),
);
// Up to three strict-receive credits. Unused slots are zero.
const credits = a.add(b).add(c);
const room = limit.sub(balance).sub(liabilities);
const incoming = [
  a.ge(0),
  b.ge(0),
  c.ge(0),
  liabilities.ge(0),
  credits.le(room),
];
await prove(
  "Every checkout prefix fits after buying liabilities",
  incoming,
  a.le(room).and(a.add(b).le(room)).and(credits.le(room)),
);
await prove(
  "One checkout debit preserves unused output holdings",
  [
    ...incoming,
    existing.ge(0),
    existing.le(balance),
    existing.add(credits).eq(owed),
  ],
  balance.add(credits).sub(owed).eq(balance.sub(existing)),
);
await prove(
  "Issued-asset self target counts starting holdings once",
  [...incoming, owed.gt(balance), credits.eq(owed.sub(balance))],
  balance.add(credits).eq(owed),
);
