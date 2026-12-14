// Khata ka hisaab (bina server): balance, FIFO due/overdue, advance, running balance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize, withRunningBalance, addDays, daysBetween } from "../src/modules/khata/services/khataMath.js";

let id = 0;
const debit = (entryDate, amount, dueDate, kind = "udhar") => ({ id: ++id, entryDate, type: "debit", kind, amount, dueDate });
const credit = (entryDate, amount, kind = "payment") => ({ id: ++id, entryDate, type: "credit", kind, amount });
const TODAY = "2026-12-10";

test("tareekh: din jodna / farak (mahina-saal badalna)", () => {
  assert.equal(addDays("2026-12-10", 30), "2027-01-09");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(daysBetween("2026-11-10", "2026-12-10"), 30);
});

test("khaali khata: sab 0, clear", () => {
  assert.deepEqual(summarize([], TODAY), {
    totalDebit: 0, totalCredit: 0, balance: 0, outstanding: 0, advance: 0, overdue: 0,
    overdueSince: null, overdueDays: 0, nextDueDate: null, lastPaymentDate: null, status: "clear",
  });
});

test("FIFO: jama sabse purane udhar mein; overdue sirf baaki purane ka", () => {
  const s = summarize([debit("2026-10-01", 1000, "2026-10-31"), debit("2026-12-01", 2000, "2026-12-31"), credit("2026-12-05", 1500)], TODAY);
  // 1500 me se 1000 purane (overdue) mein, 500 naye mein -> overdue 0, baaki 1500 (31 Dec tak)
  assert.deepEqual([s.balance, s.outstanding, s.overdue, s.advance, s.status, s.nextDueDate, s.lastPaymentDate], [1500, 1500, 0, 0, "due", "2026-12-31", "2026-12-05"]);
});

test("aadha jama: purana udhar overdue rehta hai (kitne din se)", () => {
  const s = summarize([debit("2026-10-01", 1000, "2026-10-31"), credit("2026-11-15", 400)], TODAY);
  assert.deepEqual([s.outstanding, s.overdue, s.overdueSince, s.overdueDays, s.status], [600, 600, "2026-10-31", 40, "overdue"]);
});

test("advance: zyada jama -> advance; agla udhar pehle advance se katta", () => {
  let s = summarize([debit("2026-12-01", 500, "2026-12-31"), credit("2026-12-02", 800)], TODAY);
  assert.deepEqual([s.balance, s.outstanding, s.advance, s.status], [-300, 0, 300, "advance"]);
  s = summarize([debit("2026-12-01", 500, "2026-12-31"), credit("2026-12-02", 800), debit("2026-12-03", 200, "2026-12-04")], TODAY);
  // 200 ka udhar advance se chuka: due date nikal gayi par overdue nahi
  assert.deepEqual([s.balance, s.outstanding, s.advance, s.overdue, s.status], [-100, 0, 100, 0, "advance"]);
});

test("balance = udhar - jama = baaki - advance (hamesha), paise tak sahi", () => {
  const entries = [debit("2026-11-01", 0.1, "2026-11-02"), debit("2026-11-01", 0.2, "2026-11-02"), credit("2026-11-03", 0.3), debit("2026-11-04", 1234.57, "2026-12-20"), credit("2026-11-05", 99.99), credit("2026-11-06", 2000)];
  const s = summarize(entries, TODAY);
  assert.equal(s.totalDebit, 1234.87);
  assert.equal(s.totalCredit, 2100.29);
  assert.equal(s.balance, -865.42);
  assert.equal(Math.round((s.outstanding - s.advance) * 100), Math.round(s.balance * 100));
});

test("kram ka asar nahi (tareekh, phir id); running balance", () => {
  const entries = [credit("2026-12-02", 300), debit("2026-12-01", 1000, "2026-12-31"), debit("2026-12-02", 50, "2026-12-31")];
  assert.deepEqual(summarize([...entries].reverse(), TODAY), summarize(entries, TODAY));
  assert.deepEqual(withRunningBalance(entries, 100).map((e) => e.balance), [1100, 800, 850]);
});
