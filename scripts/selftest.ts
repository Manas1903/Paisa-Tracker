/**
 * Fast logic checks, no browser or database. Run: npm test
 * Every case here is a bug that once happened or a rule the app depends on.
 * Fixtures are FAKE statements only, never commit a real one.
 */
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { cleanTags, colorOf, mergeOptions, demoBook, kindDefaults, filterByTags, importBatches, forMonthMaths, lastEmi, nextDue, maturityOf, nextCardDue, monthlyDayRule, expenseAmount, type Book, type Recurring, type Txn } from "../src/lib/data";
import { budgetStatus } from "../src/lib/insights";
import { bestCard, billingCycle, rewardRate, rewardsEarned, CARD_CATALOG } from "../src/lib/cards";
import { CARD_REGISTRY, CARD_SOURCE_INFO } from "../src/lib/cardRegistry";
import { remindersIcs } from "../src/lib/calendar";
import { wrapped } from "../src/lib/wrapped";
import { chartCategories, outflowTotals } from "../src/lib/periods";
import { spendingRoom } from "../src/lib/insights";
import { badges, bankFlow, cardUtilisation, challenges, fire, fundQuestions, makeQuestions, netWorth, reportCard, streaks } from "../src/lib/insights";
import { dueItems, paidAt } from "@/components/cards/ComingUp";
import { holdingCalc, holdingWarning } from "@/components/sheets/Forms";
import { tripSummary } from "@/components/sheets/TripSheet";
import { fixedIncomeHoldings } from "../src/lib/mf";
import { stockPositions } from "../src/lib/stocks";
import { total } from "../src/lib/periods";
import { checkStatement, cleanMerchant, guessCard, parseDate, parsePdf, parseTable, toDrafts, type PdfLine } from "../src/lib/statements/parse";

let failed = 0;
const ok = (name: string, cond: boolean, got?: unknown) => {
  if (!cond) failed++;
  console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(got));
};
const T = (d: Date, amount: number, type: Txn["type"], merchant = "x", category = "Food", mode = "UPI"): Txn =>
  ({ id: String(Math.random()), date: d, amount, type, category, merchant, mode });
const empty: Book = { txns: [], recurring: [], goals: [], openingBalance: 150000 };
const now = new Date(2026, 10, 24, 0, 30);

// --- habits only count from the first expense, finished days only
let s = streaks([T(new Date(2026, 10, 1), 100000, "income")], now);
ok("backdated salary gives no free streaks", s.low === 0 && s.lowRun === 0 && !s.zero, s);
s = streaks([T(new Date(2026, 10, 23, 10), 100, "expense")], now);
ok("today isn't a finished day", s.low === 1 && s.lowRun === 1, s);
ok("no free delivery challenge", challenges([], now, streaks([], now))[0].value === 0);

// --- report card / FIRE need enough data
ok("partial month: no report card", reportCard({ ...empty, txns: [T(new Date(2026, 9, 30), 500, "expense")] }, now) === null);
ok("full month: report card", reportCard({ ...empty, txns: [T(new Date(2026, 9, 1), 500, "expense")] }, now) !== null);
ok("FIRE hidden with 1 week", fire({ ...empty, txns: [T(new Date(2026, 10, 17), 5000, "expense")] }, now) === null);
const f = fire(demoBook(now), now);
ok("FIRE sane on demo", !!f && f.pct > 0 && f.pct < 1, f);

// --- recurring dates
const rent: Recurring = { id: "r1", name: "Rent", kind: "Rent", type: "expense", category: "Rent", amount: 25000, day: 5, start: new Date(2026, 0, 5) };
const nov = { ...T(new Date(2026, 10, 5, 9), 25000, "expense", "Rent", "Rent"), recurringId: "r1" };
const early = { ...T(paidAt(new Date(2026, 11, 5), new Date(2026, 11, 1, 12)), 25000, "expense", "Rent", "Rent"), recurringId: "r1" };
const items = dueItems([rent], [nov, early], new Date(2026, 11, 1, 12));
ok("paying early ticks off that cycle", items.length === 0 || items[0].due.getMonth() === 0, items.map((i) => i.due.toDateString()));
ok("payments never future-dated", paidAt(new Date(2026, 10, 24), now) <= now);
ok("far-future item still has a due date", !!nextDue({ ...rent, start: new Date(2028, 5, 10), day: 10 }, now));
ok("day 31 clamps to Feb", lastEmi({ ...rent, kind: "EMI", day: 31, start: new Date(2026, 0, 31), tenure: 2 }).getDate() === 28);
ok("maturity date clamps at month end", maturityOf(new Date(2026, 0, 31), 1).getDate() === 28);
ok("card due date is today when due today", nextCardDue(24, new Date(2026, 10, 24)).getDate() === 24);
ok("monthly reminder falls back to month end", monthlyDayRule(30).includes("-1"));
ok("renamed item still matched by link", dueItems([{ ...rent, name: "House rent" }], [nov], new Date(2026, 10, 20)).every((i) => i.due.getMonth() !== 10));

// --- net worth / quiz
const nw = netWorth(demoBook(new Date(2026, 11, 1, 10)), new Date(2026, 11, 1, 10));
ok("net worth labels unique on the 1st", new Set(nw.map((p) => p.label)).size === nw.length);
const qs = makeQuestions(demoBook(now).txns, now, 5);
ok("quiz: 5 questions, no Pizza-vs-Food trick", qs.length === 5 && !qs.some((q) => [q.a.name, q.b.name].includes("Pizza") && [q.a.name, q.b.name].includes("Food")));
{ // quiz variety: over 20 games on demo data, many kinds of question, never the same kind twice in one game
  const asks = new Set<string>(); let dupInGame = false;
  for (let g = 0; g < 20; g++) {
    const game = makeQuestions(demoBook(now).txns, now, 5);
    const kinds = game.map((q) => q.ask ?? "versus");
    if (new Set(kinds.filter((k) => k !== "versus")).size !== kinds.filter((k) => k !== "versus").length) dupInGame = true;
    kinds.forEach((k) => asks.add(k));
  }
  ok("quiz: at least 6 kinds of question across games, no repeat kind within a game", asks.size >= 6 && !dupInGame, [...asks]);
}
{ // statement imports group by import id, newest first, for "delete this import"
  const imp = (d: number, id: string) => ({ ...T(new Date(2026, 10, d), 100, "expense"), importId: id, importLabel: id + ".pdf" });
  const b = importBatches([imp(3, "a"), imp(9, "a"), imp(20, "b"), T(new Date(2026, 10, 5), 50, "expense")]);
  ok("imports: two batches, newest first, counts and span right, hand-typed rows ignored", b.length === 2 && b[0].id === "b" && b[1].count === 2 && b[1].from.getDate() === 3 && b[1].to.getDate() === 9, b);
}

// --- existing MF holdings: total vs per-unit mix-up is caught
const h = holdingCalc(100, 80, "total");
ok("per-unit typed as total → warning", holdingWarning(h, "total", 95.46).includes("per-unit"));
ok("correct holding → no warning", holdingWarning(holdingCalc(100, 8000, "total"), "total", 95.46) === "");

// --- statements
ok("dates: 05/11/26", parseDate("05/11/26")?.getDate() === 5);
ok("dates: 05 Nov 2026", parseDate("05 Nov 2026")?.getMonth() === 10);
ok("merchant: UPI narration", cleanMerchant("UPI-SWIGGY LIMITED-swiggy.payu@hdfcbank-HDFC0000001-631234567890-Pay") === "Swiggy");
ok("merchant: ref numbers dropped", !/\d{5}/.test(cleanMerchant("NEFT CR-ACME TECH PVT LTD-N305260000123")));
// Same CSV reader the app uses (SheetJS), so quoted "1,25,000.00" amounts survive.
const wb = XLSX.read(readFileSync(new URL("../test/fixtures/hdfc-bank-fake.csv", import.meta.url), "utf8"), { type: "string", raw: true });
const parsed = parseTable(XLSX.utils.sheet_to_json<string[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false }).map((r) => r.map(String)));
const chk = checkStatement(parsed);
ok("HDFC CSV: 7 rows, balance reconciles", parsed.lines.length === 7 && chk.balanced === true, { n: parsed.lines.length, chk });
const broken = { ...parsed, lines: parsed.lines.filter((l) => !/AMAZON/.test(l.desc)) };
ok("CSV dates stay day-first (02/11/26 = 2 Nov)", parsed.lines[0].date.getMonth() === 10 && parsed.lines[0].date.getDate() === 2, parsed.lines[0].date);
ok("missing row is caught", checkStatement(broken).balanced === false && checkStatement(broken).badRows.length === 1);
const drafts = toDrafts(parsed.lines, false, [], {});
const bill = drafts.find((d) => d.type === "transfer");
ok("bank-side card bill → transfer, included, not spending", !!bill && bill.include && bill.category === "Card bill", bill);
const twice = toDrafts(parsed.lines, false, [{ ...T(bill!.date, bill!.amount, "transfer"), account: "SBI Pulse" }], {});
ok("bill already logged from the other statement → duplicate", twice.some((d) => d.type === "transfer" && !d.include && d.note === "Already logged"));
ok("card guessed from statement text", guessCard("PAYMENT TO SBI CARD", ["HDFC Swiggy", "SBI Pulse"]) === "SBI Pulse");
const statementDay = new Date(2026, 10, 5);
const ambiguousBill = toDrafts([{ date: statementDay, desc: "ELECTRICITY BILLPAY BESCOM", amount: 2200, credit: false }], false, [], {}, { cards: ["SBI Pulse"] })[0];
ok("utility billpay stays an expense", ambiguousBill.type === "expense");
const explicitBill = toDrafts([{ date: statementDay, desc: "IB BILLPAY SBI CARD", amount: 2200, credit: false }], false, [], {}, { cards: ["SBI Pulse"] })[0];
ok("known-card IB BILLPAY is a transfer", explicitBill.type === "transfer");
for (const desc of ["SBI CARD AUTOPAY", "ACH D- SBICARD", "BBPS SBI CARD 1234", "ONECARD REPAYMENT"]) {
  const draft = toDrafts([{ date: statementDay, desc, amount: 2200, credit: false }], false, [], {}, { cards: ["SBI Pulse", "OneCard"] })[0];
  ok(`card bill debit stays a transfer: ${desc}`, draft.type === "transfer" && draft.include);
}
const credRent = toDrafts([{ date: statementDay, desc: "CRED UPI RENT PAYMENT", amount: 2200, credit: false }], false, [], {}, { cards: ["SBI Pulse"] })[0];
ok("CRED rent is not mistaken for a card bill", credRent.type === "expense");
const credBankRent = toDrafts([{ date: statementDay, desc: "UPI/CRED RENT PAYMENT HDFC BANK", amount: 2200, credit: false }], false, [], {}, { cards: ["HDFC Swiggy"] })[0];
ok("CRED rent stays an expense even with the bank name in its narration", credBankRent.type === "expense");
const receivedBill = toDrafts([{ date: statementDay, desc: "AUTOPAY PAYMENT RECD", amount: 2200, credit: true }], true, [], {}, { account: "SBI Pulse" })[0];
const bbpsReceived = toDrafts([{ date: statementDay, desc: "BBPS PMT RECVD", amount: 2200, credit: true }], true, [], {}, { account: "SBI Pulse" })[0];
ok("card statement autopay credit is a transfer, not income", receivedBill.type === "transfer" && receivedBill.include);
ok("card statement BBPS credit is a transfer, not income", bbpsReceived.type === "transfer" && bbpsReceived.include);
const unknownCardCredit = toDrafts([{ date: statementDay, desc: "ACCOUNT ADJUSTMENT CR", amount: 300, credit: true }], true, [], {}, { account: "SBI Pulse" })[0];
ok("unknown card credit requires review and is never income", unknownCardCredit.type !== "income" && !unknownCardCredit.include && unknownCardCredit.note === "Review card-statement credit");
const refundDraft = toDrafts([{ date: statementDay, desc: "AMAZON REFUND", amount: 500, credit: true }], false, [], {})[0];
ok("statement refund reduces expense", refundDraft.type === "expense" && refundDraft.isRefund === true && expenseAmount(refundDraft) === -500);
const debitPos = toDrafts([{ date: statementDay, desc: "POS 1234 ZOMATO", amount: 500, credit: false }], false, [], {})[0];
ok("bank POS purchase uses debit card mode, not credit card", debitPos.mode === "DebitCard" && debitPos.type === "expense");
const unknownDirection = toDrafts([{ date: statementDay, desc: "BANK ROW", amount: 500, credit: false, uncertain: true }], false, [], {})[0];
ok("unknown bank debit or credit requires review", !unknownDirection.include && unknownDirection.note === "Check debit or credit");
ok("unknown statement direction cannot pass reconciliation", checkStatement({ lines: [{ date: statementDay, desc: "BANK ROW", amount: 500, credit: false, uncertain: true }] }).balanced === false);

// --- salary cut-off: 30 Aug salary counts for September, spending keeps its date
const shifted = forMonthMaths([T(new Date(2026, 7, 30), 100000, "income", "Employer", "Salary"), T(new Date(2026, 7, 30), 500, "expense")], 25);
ok("salary on/after cut-off moves to next month", shifted[0].date.getMonth() === 8 && shifted[0].date.getDate() === 1);
ok("spending keeps its real date", shifted[1].date.getMonth() === 7);
ok("cut-off off → unchanged", forMonthMaths([T(new Date(2026, 7, 30), 1, "income", "E", "Salary")], null)[0].date.getMonth() === 7);

// --- cards: spends leave the bank only when the bill is paid
const cardFlow = bankFlow([
  { ...T(new Date(2026, 9, 5), 30000, "expense", "Amazon", "Shopping", "Card"), account: "SBI Pulse" },
  T(new Date(2026, 9, 6), 500, "expense"),
  { ...T(new Date(2026, 10, 10), 30000, "transfer", "SBI Pulse bill", "Card bill", "NetBanking"), account: "SBI Pulse" },
], new Date(2026, 10, 1));
ok("before the bill: bank lost only UPI spend, card owes 30k", cardFlow.bankSpend === 500 && cardFlow.billsPaid === 0 && cardFlow.cardDues === 30000, cardFlow);
const unnamedCardPayment = bankFlow([
  { ...T(new Date(2026, 10, 2), 30000, "expense", "Amazon", "Shopping", "Card"), account: "SBI Pulse" },
  T(new Date(2026, 10, 20), 30000, "transfer", "Card bill", "Card bill", "NetBanking"),
]);
ok("unassigned card-bill transfer reduces aggregate dues", unnamedCardPayment.cardDues === 0 && unnamedCardPayment.unassignedCardPayments === 30000, unnamedCardPayment);
const legacyPos = bankFlow([T(new Date(2026, 10, 2), 500, "expense", "Zomato", "Food", "Card")]);
ok("legacy accountless bank POS does not create card dues", legacyPos.cardDues === 0 && legacyPos.bankSpend === 500, legacyPos);
ok("card purchases count in swipe month; later payment is not a second expense",
  total([
    { ...T(new Date(2026, 9, 5), 30000, "expense", "Amazon", "Shopping", "Card"), account: "SBI Pulse" },
    { ...T(new Date(2026, 10, 10), 30000, "transfer", "SBI Pulse bill", "Card bill", "NetBanking"), account: "SBI Pulse" },
  ], "expense", new Date(2026, 9, 1), new Date(2026, 10, 1)) === 30000
  && total([
    { ...T(new Date(2026, 9, 5), 30000, "expense", "Amazon", "Shopping", "Card"), account: "SBI Pulse" },
    { ...T(new Date(2026, 10, 10), 30000, "transfer", "SBI Pulse bill", "Card bill", "NetBanking"), account: "SBI Pulse" },
  ], "expense", new Date(2026, 10, 1), new Date(2026, 11, 1)) === 0);
const nwDemo = netWorth(demoBook(now), now).at(-1)!;
ok("net worth = cash + investments − loans − card dues + owed to you", Math.abs(nwDemo.value - (nwDemo.cash + nwDemo.invest - nwDemo.loans - nwDemo.dues + nwDemo.owed)) < 1 && nwDemo.owed === 2400);
ok("salary credit → income/Salary", drafts.some((d) => d.type === "income" && d.category === "Salary"));
const cardLunch = { ...T(new Date(2026, 10, 2), 1000, "expense", "Cafe", "Food", "Card"), account: "SBI Pulse", split: [{ name: "Aman", amount: 1000, settled: false }] };
const cardSplitOwed = bankFlow([cardLunch]);
ok("card split increases card due and records friend share owed", cardSplitOwed.cardDues === 2000 && cardSplitOwed.owedToYou === 1000, cardSplitOwed);
const cardLunchPaid = bankFlow([cardLunch, { ...T(new Date(2026, 10, 20), 2000, "transfer", "Card bill", "Bills", "UPI"), account: "SBI Pulse" }]);
ok("card split: friend share leaves bank once, via the bill", cardLunchPaid.bankSpend === 0 && cardLunchPaid.billsPaid === 2000 && cardLunchPaid.cardDues === 0, cardLunchPaid);
const settledCardLunch = { ...cardLunch, split: [{ name: "Aman", amount: 1000, settled: true }] };
const cardSplitSettled = bankFlow([settledCardLunch]);
ok("settled card split reimbursement is bank income", cardSplitSettled.income === 1000 && cardSplitSettled.owedToYou === 0, cardSplitSettled);
const heldFd = { ...T(new Date(2026, 10, 24), 10000, "invest", "Test FD", "FD"), annualRate: 12, tenureMonths: 12, compoundingFrequency: "quarterly" as const };
const held = fixedIncomeHoldings([], [heldFd], new Date(2026, 10, 25))[0];
ok("FD estimate accrues smoothly by elapsed days", !!held && held.value > 10000 && held.value < 10010);
const futureLoan: Recurring = { id: "future-loan", name: "Loan", kind: "EMI", type: "expense", category: "EMI", amount: 10000, day: 1, start: new Date(2026, 0, 1), tenure: 12, annualRate: 12, loanPrincipal: 100000 };
const loanTxn = { ...T(new Date(2026, 0, 2), 10000, "expense", "Loan", "EMI"), recurringId: "future-loan" };
const loanNow = netWorth({ ...empty, txns: [loanTxn], recurring: [futureLoan] }, new Date(2026, 0, 3), 1)[0];
ok("known-rate loan liability is below original principal after payment", loanNow.loans < 100000 && loanNow.loans > 0, loanNow.loans);
const legacyLoan: Recurring = { id: "legacy-loan", name: "Legacy loan", kind: "EMI", type: "expense", category: "EMI", amount: 10378, day: 1, start: new Date(2024, 10, 1), tenure: 60, annualRate: 9, loanPrincipal: 500000 };
const legacyLoanNow = netWorth({ ...empty, recurring: [legacyLoan] }, new Date(2026, 10, 24), 1)[0];
ok("loan with no logged EMI payments counts installments elapsed by date", legacyLoanNow.loans < 400000 && legacyLoanNow.loans > 300000, legacyLoanNow.loans);
const stockLot = { ...T(new Date(2026, 0, 1), 1000, "invest", "Test stock", "Stocks"), stockSymbol: "NSE:TEST", stockQuantity: 1, stockUnitPrice: 1000 };
ok("future stock purchases are excluded from current holdings", stockPositions([{ ...stockLot, date: new Date(2026, 1, 1) }], { "NSE:TEST": { price: 1100, updatedAt: "2026-02-01" } }, new Date(2026, 0, 15)).length === 0);
ok("same-day stock purchase has no misleading annualized XIRR", stockPositions([stockLot], { "NSE:TEST": { price: 1100, updatedAt: "2026-01-01" } }, new Date(2026, 0, 1))[0].xirr === undefined);

// --- gamification for cards & portfolio
const withCards: Book = { ...empty, cards: [{ name: "SBI Pulse", limit: 100000 }], txns: [{ ...T(new Date(2026, 10, 3), 20000, "expense", "Amazon", "Shopping", "Card"), account: "SBI Pulse" }] };
const bs = badges(withCards, now, streaks(withCards.txns, now), 0, { value: 120000, gain: 500 });
ok("badge: card under 30% (20k of 1L)", bs.find((b) => b.key === "card")!.got);
ok("badge: portfolio in green + ₹1L portfolio", bs.find((b) => b.key === "chart")!.got && bs.find((b) => b.key === "piggy")!.got);
ok("challenge: card dues vs 30% of limits", challenges(withCards.txns, now, streaks(withCards.txns, now), cardUtilisation(withCards)).some((c) => /Card dues/.test(c.name)));
const fq = fundQuestions([{ name: "UTI Nifty 50 Index Fund - Direct", gainPct: 5.2 }, { name: "Parag Parikh Flexi Cap Fund - Direct", gainPct: 5.7 }]);
ok("quiz: fund question with % and short names", fq.length === 1 && fq[0].unit === "pct" && fq[0].a.name === "UTI Nifty 50 Index");

// --- rewards, best card, billing cycle
const swiggy = { name: "HDFC Swiggy" }, octane = { name: "SBI BPCL Octane" }, plain = { name: "Axis Ace", rewards: { base: 1.5 } };
ok("registry: Swiggy order on HDFC Swiggy = 10%", rewardRate(swiggy, "Swiggy", "Food") === 10);
ok("best card for BPCL fuel = Octane", bestCard([swiggy, octane, plain], "BPCL PETROL PUMP", "Transport")?.card === "SBI BPCL Octane");
ok("best card for groceries = 1.5% base card", bestCard([swiggy, octane, plain], "DMart", "Food")?.card === "Axis Ace");
ok("odd keyword characters don't crash", rewardRate({ name: "X", rewards: { base: 1, bonus: [{ match: "(c++", rate: 5 }] } }, "a(c++ shop", "Other") === 5);
const excludedCard = { name: "X", rewards: { base: 1, exclude: "fuel", bonus: [{ match: "bpcl", rate: 10 }] } };
const excludedSpend = { ...T(new Date(2026, 10, 5), 1000, "expense", "BPCL", "Fuel", "Card"), account: "X" };
ok("excluded spend earns zero even when a bonus keyword matches", rewardRate(excludedCard, "BPCL", "Fuel") === 0
  && rewardsEarned(excludedCard, [excludedSpend], new Date(2026, 10, 1), new Date(2026, 11, 1)) === 0);
ok("whole-word reward exclusion does not treat Chemist as EMI", rewardRate({ name: "X", rewards: { base: 1, exclude: "emi" } }, "Chemist Warehouse", "Health") === 1);
ok("reward bonus matches concatenated bank merchant token", rewardRate({ name: "X", rewards: { base: 1, bonus: [{ match: "swiggy", rate: 5 }] } }, "SWIGGYINSTAMART", "Shopping") === 5);
ok("reward bonus matches concatenated fuel merchant token", rewardRate({ name: "X", rewards: { base: 1, bonus: [{ match: "bpcl", rate: 5 }] } }, "BPCLFUEL STN", "Transport") === 5);
const cappedCard = { name: "Cap test", statementDay: 10, rewards: { base: 1, bonus: [{ match: "swiggy", rate: 10, capPerMonth: 1500 }] } };
const cappedSpends = [
  { ...T(new Date(2026, 10, 12), 20000, "expense", "Swiggy", "Food", "Card"), account: "Cap test" },
  { ...T(new Date(2026, 10, 20), 20000, "expense", "Swiggy", "Food", "Card"), account: "Cap test" },
];
ok("bonus cap applies across one billing cycle", rewardsEarned(cappedCard, cappedSpends, new Date(2026, 10, 11), new Date(2026, 11, 11)) === 1500);
ok("bonus cap resets in the next billing cycle", rewardsEarned(cappedCard, [
  ...cappedSpends,
  { ...T(new Date(2026, 11, 12), 20000, "expense", "Swiggy", "Food", "Card"), account: "Cap test" },
], new Date(2026, 10, 11), new Date(2027, 0, 11)) === 3000);
const splitRewardCard = { name: "Split minimum", rewards: { base: 0, bonus: [{ match: "cafe", rate: 10 }], minTransaction: 1000 } };
const splitRewardSpend = { ...T(new Date(2026, 10, 5), 600, "expense", "Cafe", "Food", "Card"), account: "Split minimum", split: [{ name: "Aman", amount: 400, settled: false }] };
ok("reward minimum uses the full card charge, including friends' shares", rewardsEarned(splitRewardCard, [splitRewardSpend], new Date(2026, 10, 1), new Date(2026, 11, 1)) === 100);
const shortCycle = { name: "Short cycle", statementDay: 28, rewards: { base: 0, bonus: [{ match: "shop", rate: 10, capPerMonth: 100 }] } };
const shortCycleSpends = [
  { ...T(new Date(2026, 9, 30), 2000, "expense", "Shop", "Shopping", "Card"), account: "Short cycle" },
  { ...T(new Date(2026, 10, 30), 2000, "expense", "Shop", "Shopping", "Card"), account: "Short cycle" },
];
ok("day 29–31 billing cycles keep separate reward caps", rewardsEarned(shortCycle, shortCycleSpends, new Date(2026, 9, 1), new Date(2026, 11, 1)) === 200);
const fallbackCard = { name: "Fallback", rewards: { base: 1, bonus: [{ match: "swiggy", rate: 10, capPerMonth: 1500, fallbackToBase: true }] } };
ok("a source-authorized capped bonus can fall back to base", rewardsEarned(fallbackCard, cappedSpends.map((t) => ({ ...t, account: "Fallback" })), new Date(2026, 10, 1), new Date(2026, 11, 1)) === 1750);
const spendLimited = { name: "Spend limit", rewards: { base: 0, bonus: [{ match: "shop", rate: 5 }], spendCapPerMonth: 10000 } };
const largeSpend = { ...T(new Date(2026, 10, 5), 20000, "expense", "Shop", "Shopping", "Card"), account: "Spend limit" };
ok("eligible spend cap limits the spend used for the estimate", rewardsEarned(spendLimited, [largeSpend], new Date(2026, 10, 1), new Date(2026, 11, 1)) === 500);
ok("a saved rate overrides the registry", rewardRate({ name: "HDFC Swiggy", rewards: { base: 0.3, bonus: [] } }, "Swiggy", "Food") === 0.3);
ok("registry keys are catalog cards with HTTPS sources and checked dates", Object.entries(CARD_REGISTRY).every(([name, entry]) =>
  CARD_CATALOG.some((card) => card.name === name) && entry.source.startsWith("https://") && /^\d{4}-\d{2}-\d{2}$/.test(entry.checkedOn)));
ok("every catalog card has a checked official source link", CARD_CATALOG.every((card) => CARD_SOURCE_INFO[card.name]?.source.startsWith("https://")
  && /^\d{4}-\d{2}-\d{2}$/.test(CARD_SOURCE_INFO[card.name].checkedOn)));
ok("old reward JSON without caps or exclusions still works", rewardRate({ name: "Old", rewards: { base: 1, bonus: [{ match: "shop", rate: 4 }] } }, "Shop", "Other") === 4);
const cyc = billingCycle({ name: "C", statementDay: 15 }, new Date(2026, 10, 20));
ok("billing cycle: 16 Nov → 15 Dec", !!cyc && cyc.start.getDate() === 16 && cyc.start.getMonth() === 10 && cyc.end.getMonth() === 11 && cyc.end.getDate() === 15, cyc);

// --- budgets
const bst = budgetStatus([T(new Date(2026, 10, 3), 9000, "expense"), T(new Date(2026, 10, 4), 1000, "expense", "Amazon", "Shopping")], { Food: 8000, Shopping: 5000 }, now);
ok("budget over / ok levels", bst.find((b) => b.cat === "Food")!.level === "over" && bst.find((b) => b.cat === "Shopping")!.level === "ok");
const bTrip = budgetStatus([T(new Date(2026, 10, 3), 2000, "expense", "Uber", "Transport"), { ...T(new Date(2026, 10, 5), 9000, "expense", "IndiGo", "Transport"), tripId: "goa" }], { Transport: 5000 }, now);
ok("budget: trip spends stay out of the monthly budget", bTrip[0].spent === 2000 && bTrip[0].level === "ok", bTrip);

// --- split bills: your share is spending; friends' share leaves the bank, then comes back when settled
const lunch = { ...T(new Date(2026, 10, 2), 1000, "expense", "Cafe", "Food", "UPI"), split: [{ name: "Aman", amount: 1000, settled: false }] };
const fl = bankFlow([lunch]);
ok("split: bank paid 2000, owed 1000", fl.bankSpend === 2000 && fl.owedToYou === 1000, fl);
const fl2 = bankFlow([{ ...lunch, split: [{ name: "Aman", amount: 1000, settled: true }] }]);
ok("split settled: money back in bank, nothing owed", fl2.bankSpend - fl2.income === 1000 && fl2.owedToYou === 0, fl2);

// --- reminders calendar file
const ics = remindersIcs([rent, { ...rent, id: "e1", name: "Car loan", kind: "EMI", tenure: 12, day: 31 }], [{ name: "SBI Pulse", dueDay: 3 }], now);
ok("calendar: events, monthly repeat, last-day rule, EMI end, alarm", ics.includes("BEGIN:VCALENDAR") && (ics.match(/BEGIN:VEVENT/g) ?? []).length === 3
  && ics.includes("BYMONTHDAY=5") && ics.includes("BYMONTHDAY=31,-1;BYSETPOS=1") && /UNTIL=\d{8}/.test(ics) && ics.includes("TRIGGER:-PT15H"));

// --- wrapped
const wr = wrapped(demoBook(now).txns, 2026);
ok("wrapped: has spend, top category, favourite place", !!wr && wr.spent > 0 && !!wr.topCat && wr.visits > 0, wr && { spent: wr.spent, topCat: wr.topCat });
ok("wrapped: null with no data", wrapped([], 2026) === null);

// --- real fund value replaces the assumed return in today's net worth
const demo = demoBook(now);
const assumed = netWorth(demo, now).at(-1)!, real = netWorth(demo, now, undefined, { value: 1, invested: 402000 }).at(-1)!;
// The synthetic stock lots remain in net worth; the linked mutual funds use the supplied live value.
ok("net worth uses live fund value when given", real.invest > 10 && real.invest < assumed.invest - 1000 && assumed.invest > 100000, { real: real.invest, assumed: assumed.invest });

// --- your own categories (e.g. Trip) get their own steady colour, never Other's grey
ok("custom category colour: not grey, same every time", colorOf("Trip", false) !== colorOf("Other", false) && colorOf("Trip", false) === colorOf("Trip", false) && colorOf("Food", false) === "#2a78d6", colorOf("Trip", false));

// --- tags: one category per row (no double counting) + any number of tags for search and the dashboard filter
ok("tags: cleaned, lowercased, no #, no duplicates", JSON.stringify(cleanTags(" #Goa, office,, goa ,Gift")) === JSON.stringify(["goa", "office", "gift"]));
{
  const tg = (amount: number, tags?: string[]) => ({ ...T(new Date(2026, 10, 3), amount, "expense"), tags });
  const rows = [tg(100, ["office"]), tg(200, ["office", "reimbursable"]), tg(300), tg(400, ["gift"])];
  const sum = (xs: Txn[]) => xs.reduce((a, t) => a + t.amount, 0);
  ok("filter: only #office", sum(filterByTags(rows, ["office"], [])) === 300);
  ok("filter: hide #reimbursable", sum(filterByTags(rows, [], ["reimbursable"])) === 800);
  ok("filter: only #office, hide #reimbursable", sum(filterByTags(rows, ["office"], ["reimbursable"])) === 100);
  ok("filter: none = everything, same rows", filterByTags(rows, [], []) === rows);
}
// --- left to spend: salary + Flexipay − commitments, then spent vs left; a logged rent bill isn't counted twice
{
  const now10 = new Date(2026, 11, 10, 12); // 10 Dec: 22 days left incl. today
  const rec = (name: string, kind: Recurring["kind"], amount: number, type: Recurring["type"] = "expense"): Recurring =>
    ({ id: name, name, kind, type, category: kind === "Salary" ? "Salary" : name, amount, day: 1, start: new Date(2026, 0, 1) });
  const recurring = [rec("Salary", "Salary", 100000, "income"), rec("Rent", "Rent", 30000), rec("SIP", "SIP", 10000, "invest")];
  const rows: Txn[] = [
    { ...T(new Date(2026, 11, 1), 100000, "income", "Acme", "Salary") },
    { ...T(new Date(2026, 11, 1), 5000, "income", "Acme", "Flexipay") },
    { ...T(new Date(2026, 11, 2), 30000, "expense", "Rent", "Rent"), recurringId: "Rent" },   // pays a commitment
    { ...T(new Date(2026, 11, 3), 4000, "expense", "Swiggy", "Food") },
    { ...T(new Date(2026, 11, 10, 9), 500, "expense", "Chai", "Food") },                    // today
  ];
  const r = spendingRoom(rows, recurring, now10);
  ok("left to spend: 1,05,000 − 40,000 = 65,000 free, 4,500 spent, 60,500 left", r.month.income === 105000 && r.month.commitments === 40000 && r.month.free === 65000 && r.month.spent === 4500 && r.month.left === 60500, r.month);
  ok("left to spend: per day over the 22 days left", r.month.daysLeft === 22 && Math.round(r.month.perDay) === 2750, r.month);
  ok("left to spend: today = (65,000 − 4,000) / 22 allowance, 500 spent", Math.round(r.day.budget) === 2773 && r.day.spent === 500, r.day);
  const prof = { salary: 90000, flexipay: 10000 };
  const unlogged = spendingRoom(rows.filter((t) => t.type !== "income"), recurring, now10, prof);
  ok("profile salary: used while this month's salary isn't logged (1,00,000)", unlogged.month.income === 100000, unlogged.month);
  ok("profile salary: a month logged lower uses the logged amount", spendingRoom(rows, recurring, now10, { salary: 120000, flexipay: 0 }).month.income === 105000);
  ok("profile salary: a bonus above it never counts", spendingRoom([...rows, { ...T(new Date(2026, 11, 5), 50000, "income", "Acme", "Salary") }], recurring, now10, prof).month.income === 100000);
  ok("profile salary: year = 1,00,000 × 12", unlogged.year.income === 1200000, unlogged.year);
  const lateStart = recurring.map((x) => (x.kind === "Salary" ? x : { ...x, start: new Date(2026, 10, 1) })); // EMI/rent added to the app in Nov
  const yr = spendingRoom(rows, lateStart, now10, prof).year;
  ok("year commitments: monthly items × 12 even if added to the app late (4,80,000)", yr.commitments === 480000, yr);
  const future = recurring.map((x) => (x.kind === "SIP" ? { ...x, start: new Date(2027, 0, 5) } : x)); // SIP set to start next month
  ok("month commitments: every running commitment counts, even one starting next month (40,000)", spendingRoom(rows, future, now10, prof).month.commitments === 40000);
  ok("month commitments: a finished EMI doesn't count", spendingRoom(rows, [...recurring, { ...recurring[1], id: "Old", name: "Old", kind: "EMI", amount: 9999, start: new Date(2024, 0, 1), tenure: 12 }], now10, prof).month.commitments === 40000);
  ok("year commitments: a yearly item counts once", spendingRoom(rows, [...recurring, { ...recurring[1], id: "Ins", name: "Ins", kind: "Bill", amount: 12000, month: 2 }], now10, prof).year.commitments === 492000);
  const withSaving = [...recurring, { ...recurring[1], id: "Save", name: "Savings account", kind: "Saving" as const, ...kindDefaults("Saving", "Savings account"), amount: 15000 }];
  ok("saving: a commitment in left to spend (40,000 + 15,000)", spendingRoom(rows, withSaving, now10, prof).month.commitments === 55000);
  ok("saving: set aside as 'invest' in category Savings", kindDefaults("Saving", "x").type === "invest" && kindDefaults("Saving", "x").category === "Savings");
  const book1: Book = { txns: [{ ...T(new Date(2025, 0, 5), 15000, "invest", "Savings account", "Savings") }], recurring: [], goals: [], openingBalance: 15000 };
  ok("saving: keeps its face value in net worth (no 12% growth)", Math.round(netWorth(book1, now10).at(-1)!.invest) === 15000, netWorth(book1, now10).at(-1));
  const early = spendingRoom(rows.filter((t) => t.category !== "Salary"), recurring, now10);
  ok("left to spend: salary not in yet → expected salary counts", early.month.income === 105000, early.month);
}

// --- dashboard breakdowns: your own categories by name, trips as one slice, card bills never counted as spending
{
  const at = new Date(2026, 10, 10), a = new Date(2026, 10, 1), b = new Date(2026, 11, 1);
  const rows: Txn[] = [
    { ...T(at, 1000, "expense", "Swiggy", "Food") },
    { ...T(at, 4000, "expense", "Airbnb", "Stay") },                      // custom category
    { ...T(at, 2500, "expense", "IndiGo", "Transport"), tripId: "goa" },   // on a trip
    { ...T(at, 3000, "invest", "SIP", "Mutual funds") },
    { ...T(at, 9999, "transfer", "Card bill", "Card bill") },              // bill payment: not spending
  ];
  const o = outflowTotals(rows, a, b, new Map([["goa", "Goa"]]));
  ok("where it went: Stay by name, trip as one slice, investments, no card bill", JSON.stringify(o.map((x) => x.name)) === JSON.stringify(["Stay", "Investments", "Trip: Goa", "Food"]), o);
  const cats = chartCategories(new Map([["Stay", 1], ["Food", 1]]), new Map([["Health", 1]]));
  ok("category list: built-ins, then own (Health, Stay), Other last", cats.slice(-3).join() === "Health,Stay,Other" && cats[0] === "Food", cats);
}
ok("tags: at most 12 (fits the database cap)", cleanTags(Array.from({ length: 15 }, (_, i) => "t" + i)).length === 12);

// --- trips: total, budget left, per day, by category (demo Goa trip: 4 days, budget 30,000)
{
  const demoTrips = demoBook(now);
  const g = tripSummary(demoTrips.trips![0], demoTrips.txns);
  ok("trip: Goa total 21,650 over 4 days, 8,350 left, 5 bills", g.total === 21650 && g.days === 4 && g.left === 8350 && g.bills.length === 5 && Math.round(g.perDay!) === 5413, g);
  ok("trip: categories biggest first", g.categories[0].name === "Stay" && g.categories.length === 4, g.categories);
}

// --- bank PDF with right-aligned amount columns (fake data, same geometry as a real HDFC statement)
{
  const cell = (x: number, s: string, end?: number) => ({ x, s, end: end ?? x + s.length * 4.5 });
  // header columns start at 405 (Withdrawal) and 491 (Deposit); amounts end at each column's right edge
  const header: PdfLine = { y: 0, items: [cell(40, "Date"), cell(144, "Narration"), cell(405, "Withdrawal Amt.", 470), cell(491, "Deposit Amt.", 545), cell(564, "Closing Balance", 630)] };
  const row = (y: number, date: string, desc: string, amt: string, debit: boolean, bal: string): PdfLine =>
    ({ y, items: [cell(40, date), cell(144, desc), debit ? cell(470 - amt.length * 4.5, amt, 470) : cell(545 - amt.length * 4.5, amt, 545), cell(630 - bal.length * 4.5, bal, 630)] });
  const pdf = parsePdf([header,
    row(-10, "01/04/26", "UPI-CHAI POINT-ABC", "450.00", true, "9,550.00"),
    row(-20, "02/04/26", "NEFT CR-ACME CORP SALARY APR", "50,000.00", false, "59,550.00"),
    row(-30, "03/04/26", "NEFT CR-SALMAN K-LOAN BACK", "2,000.00", false, "61,550.00"),
    row(-40, "04/04/26", "ACH D-BIG RENT CO", "12,345.00", true, "49,205.00"),
  ], false);
  ok("PDF: right-aligned amounts land in the right column (2 debits, 2 credits)", pdf.lines.filter((l) => l.credit).length === 2 && !pdf.lines[0].credit && pdf.lines[1].credit && !pdf.lines[3].credit, pdf.lines.map((l) => l.credit));
  const keyword = toDrafts(pdf.lines, false, [], {}, {});
  const listed = toDrafts(pdf.lines, false, [], {}, { salaryFrom: ["acme corp"] });
  ok("salary: with 'Salary comes from', only that payer is salary (not 'SALMAN')", listed.filter((d) => d.category === "Salary").length === 1 && listed[1].category === "Salary" && listed[2].category !== "Salary", listed.map((d) => d.category));
  ok("salary: without it, keyword guess still works", keyword[1].category === "Salary", keyword.map((d) => d.category));
}

{
  const m = mergeOptions({ expense: ["Gym", " Pets "], mode: ["Amazon Pay"] }, { expense: ["gym", "Gifts", ""], income: ["Rent in"] });
  ok("custom options: union, trimmed, case-insensitive dedupe keeps first spelling", JSON.stringify(m) === JSON.stringify({ expense: ["Gym", "Pets", "Gifts"], mode: ["Amazon Pay"], income: ["Rent in"] }), m);
  ok("custom options: empty lists dropped", JSON.stringify(mergeOptions({ expense: [" "] }, {})) === "{}");
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
