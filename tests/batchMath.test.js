// Batch ke niyam (pure): FEFO, expiry, bina batch ka maal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planRemoval, stockState, daysLeft, isExpired } from "../src/modules/inventory/services/batchMath.js";

const today = "2026-12-24";
const batches = [
  { id: 1, quantity: 5, expiryDate: "2027-06-30" },
  { id: 2, quantity: 4, expiryDate: "2026-12-23" }, // khatam
  { id: 3, quantity: 3, expiryDate: "2027-01-05" },
  { id: 4, quantity: 2, expiryDate: null },
];

test("expiry ke din tak bikta hai, agle din nahi", () => {
  assert.equal(isExpired({ expiryDate: "2026-12-24" }, today), false);
  assert.equal(isExpired({ expiryDate: "2026-12-23" }, today), true);
  assert.equal(isExpired({ expiryDate: null }, today), false);
  assert.equal(daysLeft("2027-01-08", today), 15);
  assert.equal(daysLeft(null, today), null);
});

test("stockState: expired aur bina batch ka maal alag", () => {
  assert.deepEqual(stockState(20, batches, today), { expired: 4, unbatched: 6, sellable: 16 });
});

test("bikri FEFO: jaldi khatam hone wala pehle, expired kabhi nahi, bina batch ka aakhir mein", () => {
  const { allocations, short } = planRemoval({ batches, unbatched: 6, quantity: 12, today });
  assert.deepEqual(allocations, [{ batchId: 3, quantity: 3 }, { batchId: 1, quantity: 5 }, { batchId: 4, quantity: 2 }, { batchId: null, quantity: 2 }]);
  assert.equal(short, 0);
  assert.equal(planRemoval({ batches, unbatched: 6, quantity: 20, today }).short, 4); // 16 hi bikne layak
});

test("expired hatana: sabse purani expiry pehle; adjust: pehle bina batch ka", () => {
  assert.deepEqual(planRemoval({ batches, unbatched: 0, quantity: 4, today, mode: "expired" }).allocations, [{ batchId: 2, quantity: 4 }]);
  assert.deepEqual(planRemoval({ batches, unbatched: 6, quantity: 7, today, mode: "adjust" }).allocations, [{ batchId: null, quantity: 6 }, { batchId: 2, quantity: 1 }]);
});

test("counter bill: aadha pack line mein nahi (whole)", () => {
  const { allocations, short } = planRemoval({ batches: [{ id: 1, quantity: 1.5, expiryDate: null }], unbatched: 0.5, quantity: 2, today, whole: true });
  assert.deepEqual(allocations, [{ batchId: 1, quantity: 1 }]);
  assert.equal(short, 1);
});
