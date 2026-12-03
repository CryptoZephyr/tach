import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/settle.ts";

test("collects a delivered open ticket inside the window", () => {
  assert.equal(decide({ state: 1, stage: "delivered", head: 100, settlesAt: 120 }), "collect");
  assert.equal(decide({ state: 1, stage: "delivered", head: 120, settlesAt: 120 }), "collect");
});

test("waits on tickets that are not delivered yet", () => {
  assert.equal(decide({ state: 1, stage: "bought", head: 100, settlesAt: 120 }), "skip");
  assert.equal(decide({ state: 1, stage: "request_stamped", head: 100, settlesAt: 120 }), "skip");
});

test("refunds anything still open after the window, delivered or not", () => {
  assert.equal(decide({ state: 1, stage: "bought", head: 121, settlesAt: 120 }), "refund");
  assert.equal(decide({ state: 1, stage: "request_stamped", head: 121, settlesAt: 120 }), "refund");
  assert.equal(decide({ state: 1, stage: "delivered", head: 121, settlesAt: 120 }), "refund");
});

test("never touches tickets already paid or refunded", () => {
  assert.equal(decide({ state: 2, stage: "delivered", head: 100, settlesAt: 120 }), "skip");
  assert.equal(decide({ state: 3, stage: "bought", head: 500, settlesAt: 120 }), "skip");
});
