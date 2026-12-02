import { test } from "node:test";
import assert from "node:assert/strict";
import { lowBalanceTransition, overBudget, parseState, refundEligible } from "../src/logic.ts";

test("refundEligible: only open tickets past the settle deadline", () => {
  assert.equal(refundEligible(1, 100, 99), true);
  assert.equal(refundEligible(1, 100, 100), false); // still collectable at the deadline block
  assert.equal(refundEligible(2, 100, 50), false); // already collected
  assert.equal(refundEligible(3, 100, 50), false); // already refunded
  assert.equal(refundEligible(0, 100, 50), false); // not bought
});

test("lowBalanceTransition: fires on the crossing, not on every poll", () => {
  const min = 100n;
  assert.equal(lowBalanceTransition(false, 99n, min), true); // entering low
  assert.equal(lowBalanceTransition(true, 50n, min), false); // still low, already alerted
  assert.equal(lowBalanceTransition(true, 150n, min), false); // recovered, alert resets elsewhere
  assert.equal(lowBalanceTransition(false, 150n, min), false); // healthy
});

test("overBudget: zero budget disables the cap", () => {
  assert.equal(overBudget(5n, 0n), false);
  assert.equal(overBudget(5n, 4n), true);
  assert.equal(overBudget(4n, 4n), true);
  assert.equal(overBudget(3n, 4n), false);
});

test("parseState: tolerates missing and corrupt state files", () => {
  assert.deepEqual(parseState(undefined), { gasSpentWei: "0", lowBalanceAlerted: false, budgetExhaustedAlerted: false });
  assert.deepEqual(parseState("not json"), { gasSpentWei: "0", lowBalanceAlerted: false, budgetExhaustedAlerted: false });
  assert.deepEqual(parseState('{"gasSpentWei":"1234","lowBalanceAlerted":true}'), {
    gasSpentWei: "1234",
    lowBalanceAlerted: true,
    budgetExhaustedAlerted: false,
  });
  assert.deepEqual(parseState('{"gasSpentWei":"DROP TABLE"}'), {
    gasSpentWei: "0",
    lowBalanceAlerted: false,
    budgetExhaustedAlerted: false,
  });
});
