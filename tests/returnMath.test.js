import { test } from "node:test";
import assert from "node:assert/strict";
import { shareOf, soldParts, stockResult, refundStatusOf } from "../src/modules/returns/services/returnMath.js";

test("rakam ka hissa: thoda-thoda lautane par jod poori line ke barabar", () => {
  let returned = 0;
  let amount = 0;
  const parts = [1, 1, 1].map((q) => {
    const share = shareOf("100.00", 3, returned, amount, q);
    returned += q;
    amount = Math.round((amount + share) * 100) / 100;
    return share;
  });
  assert.deepEqual(parts, [33.33, 33.34, 33.33]);
  assert.equal(amount, 100);
  assert.equal(shareOf(100, 4, 0, 0, 4), 100);
});

test("biki line ke batch: jod kam ho to bacha hissa bina batch ka", () => {
  assert.deepEqual(soldParts(5, null), [{ batchId: null, batchNumber: null, expiryDate: null, quantity: 5 }]);
  assert.deepEqual(
    soldParts(5, [{ batchId: 7, batchNumber: "A", expiryDate: "2027-01-01", quantity: 3 }]).map((p) => [p.batchId, p.quantity]),
    [[7, 3], [null, 2]]
  );
});

test("stock mein sirf bikne layak + bina expire (expiry ke din tak theek)", () => {
  const today = "2026-12-24";
  const at = (condition, expiryDate, variantId = 1) => stockResult({ condition, expiryDate, variantId }, today);
  assert.equal(at("sellable", "2026-12-24"), "RESTOCKED");
  assert.equal(at("sellable", null), "RESTOCKED");
  assert.equal(at("sellable", "2026-12-23"), "EXPIRED");
  for (const c of ["opened", "damaged", "expired"]) assert.equal(at(c, "2027-12-23"), "NOT_SELLABLE");
  assert.equal(at("sellable", null, null), "PRODUCT_REMOVED");
});

test("refund ki haalat: pakka tabhi jab poori rakam SUCCESS", () => {
  assert.equal(refundStatusOf(0, []), "NONE");
  assert.equal(refundStatusOf(100, [{ status: "SUCCESS", amount: 40 }, { status: "PENDING", amount: 60 }]), "PENDING");
  assert.equal(refundStatusOf(100, [{ status: "SUCCESS", amount: 40 }, { status: "FAILED", amount: 60 }]), "FAILED");
  assert.equal(refundStatusOf(100, [{ status: "FAILED", amount: 60 }, { status: "SUCCESS", amount: "100.00" }]), "SUCCESS");
});
