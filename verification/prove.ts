import { init } from "z3-solver";
import assert from "node:assert/strict";
const { Context } = await init();
const { Int, Solver } = new Context("payment");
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
