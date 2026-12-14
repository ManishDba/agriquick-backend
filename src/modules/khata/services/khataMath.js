// Khata ka hisaab: pure functions (tests seedhe jaanchte hain). Sab paise (poore number) mein: float ki galti nahi.

const toPaise = (v) => Math.round(Number(v || 0) * 100);
const toRupees = (p) => p / 100;

/** "2026-12-10" + 30 din -> "2027-01-09" */
export const addDays = (isoDate, days) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
};

/** Do tareekhon ka farak (din) */
export const daysBetween = (fromIso, toIso) => Math.round((new Date(`${toIso}T00:00:00Z`) - new Date(`${fromIso}T00:00:00Z`)) / 86_400_000);

/**
 * Entries (kisi bhi kram mein) -> khata ki haalat. Balance kahin save nahi: hamesha yahin se.
 *   totalDebit  = saara udhar (opening + udhar + debit adjustment/reversal)
 *   totalCredit = saara jama
 *   balance     = totalDebit - totalCredit  (+ = customer par baaki, - = advance)
 * Due / overdue (FIFO): jama paisa sabse purane udhar mein lagta hai; bacha jama = advance,
 * jo agle udhar mein apne aap lagta hai. Har udhar ka jo hissa baaki hai, uski due date se overdue.
 */
export const summarize = (entries, today) => {
  const sorted = [...entries].sort((a, b) => (a.entryDate < b.entryDate ? -1 : a.entryDate > b.entryDate ? 1 : a.id - b.id));
  let debit = 0;
  let credit = 0;
  let advance = 0;
  const open = []; // { dueDate, remaining } (paise), purana pehle
  let lastPaymentDate = null;

  for (const e of sorted) {
    let amt = toPaise(e.amount);
    if (e.type === "debit") {
      debit += amt;
      const used = Math.min(advance, amt);
      advance -= used;
      amt -= used;
      if (amt > 0) open.push({ dueDate: e.dueDate || e.entryDate, remaining: amt });
    } else {
      credit += amt;
      if (e.kind === "payment") lastPaymentDate = e.entryDate;
      while (amt > 0 && open.length) {
        const take = Math.min(open[0].remaining, amt);
        open[0].remaining -= take;
        amt -= take;
        if (open[0].remaining === 0) open.shift();
      }
      advance += amt;
    }
  }

  const outstanding = open.reduce((s, o) => s + o.remaining, 0);
  const overdueItems = open.filter((o) => o.dueDate < today);
  const overdue = overdueItems.reduce((s, o) => s + o.remaining, 0);
  const upcoming = open.filter((o) => o.dueDate >= today).map((o) => o.dueDate).sort();
  const oldestDue = overdueItems.map((o) => o.dueDate).sort()[0] || null;

  let status = "clear";
  if (overdue > 0) status = "overdue";
  else if (outstanding > 0) status = "due";
  else if (advance > 0) status = "advance";

  return {
    totalDebit: toRupees(debit),
    totalCredit: toRupees(credit),
    balance: toRupees(debit - credit),
    outstanding: toRupees(outstanding), // customer par baaki (>= 0)
    advance: toRupees(advance), // customer ka jama advance (>= 0)
    overdue: toRupees(overdue),
    overdueSince: oldestDue,
    overdueDays: oldestDue ? daysBetween(oldestDue, today) : 0,
    nextDueDate: upcoming[0] || null,
    lastPaymentDate,
    status, // clear | due | overdue | advance
  };
};

/** Entries -> har entry ke baad ka balance (kram: tareekh, id). Statement + ledger. */
export const withRunningBalance = (entries, openingBalance = 0) => {
  let running = toPaise(openingBalance);
  return [...entries]
    .sort((a, b) => (a.entryDate < b.entryDate ? -1 : a.entryDate > b.entryDate ? 1 : a.id - b.id))
    .map((e) => {
      running += e.type === "debit" ? toPaise(e.amount) : -toPaise(e.amount);
      return { ...e, balance: toRupees(running) };
    });
};
