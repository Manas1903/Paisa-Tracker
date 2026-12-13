import { DEFAULT_SALARY_CUTOFF } from "./config";
export type TxnType = "expense" | "income" | "invest" | "transfer"; // transfer = credit card bill paid from the bank
export type Mode = "UPI" | "Card" | "DebitCard" | "Cash" | "NetBanking" | "AutoPay" | (string & {}); // plus user-added modes

export type Txn = {
  id: string;
  date: Date;
  amount: number;
  type: TxnType;
  isRefund?: boolean; // a statement credit that reverses an expense; amount stays positive in storage
  importId?: string; importLabel?: string; // set on rows saved by one statement import (file name), so the import can be removed as a whole
  tags?: string[]; // free labels on top of the one category (search + dashboard filter); private
  tripId?: string; // the trip this spend belongs to
  category: string;
  merchant: string;
  mode: Mode;
  recurringId?: string; // set when this payment belongs to an EMI/SIP/bill/…
  account?: string; // credit card this spend / bill payment belongs to
  annualRate?: number; // optional annual yield for a one-time FD/RD deposit
  tenureMonths?: number; // optional deposit term for a one-time FD/RD entry
  institution?: string;
  product?: string;
  compoundingFrequency?: "monthly" | "quarterly" | "half-yearly" | "yearly";
  payoutFrequency?: "maturity" | "monthly" | "quarterly" | "half-yearly" | "yearly";
  maturityAmount?: number; // actual amount from the deposit receipt, if known
  maturityDate?: Date; // actual date from the deposit receipt, if known
  maturityInstruction?: "credit" | "renew-principal" | "renew-principal-interest";
  stockSymbol?: string; // exchange-qualified symbol, e.g. NSE:RELIANCE
  stockQuantity?: number; // shares bought in this lot
  stockUnitPrice?: number; // purchase price per share for this lot
  split?: SplitShare[]; // friends' shares of a bill you paid; `amount` is your share
  paidBy?: string; // a friend paid the merchant: `amount` is your share, owed to them; your bank moves only when you pay them back
  repaid?: number; // with paidBy: how much of your share you have paid back
};

export type SplitShare = { name: string; amount: number; settled: boolean };

/** Spend on a credit card: counts as spending now, leaves the bank only when the bill is paid. */
// Card statements and Quick Add attach an account. Legacy bank POS rows may say "Card"
// without an account; treating those as credit-card liabilities creates phantom dues.
export const isCardSpend = (t: Txn) => t.type === "expense" && !!t.account;
/** Full amount charged to the card, including friends' shares in a split purchase. */
export const chargedAmount = (t: Txn) => t.amount + (t.split ?? []).reduce((sum, share) => sum + share.amount, 0);
/** Refund rows keep positive stored amounts; they reduce expense and card exposure. */
export const expenseAmount = (t: Txn) => t.isRefund ? -t.amount : t.amount;

export type RewardRule = { match: string; rate: number; capPerMonth?: number; fallbackToBase?: boolean }; // cap = maximum ₹ earned by this rule per billing cycle
export type CreditCard = {
  name: string; limit?: number; dueDay?: number;
  statementDay?: number; // day the bill is generated: spends after it go to the next bill
  rewards?: { base: number; bonus?: RewardRule[]; exclude?: string; baseCapPerMonth?: number; spendCapPerMonth?: number; minTransaction?: number; roundPerTransaction?: boolean }; // % value back; exclude = keywords earning 0
};
export type CreditScore = { date: string; score: number; bureau?: string };

// Fixed order = fixed colour slot. Both columns validated (dataviz palette): light on #fff, dark on #161616.
export const CATEGORIES = [
  { name: "Food", light: "#2a78d6", dark: "#3987e5" },
  { name: "Rent", light: "#eb6834", dark: "#d95926" },
  { name: "EMI", light: "#1baf7a", dark: "#199e70" },
  { name: "Transport", light: "#eda100", dark: "#c98500" },
  { name: "Shopping", light: "#e87ba4", dark: "#d55181" },
  { name: "Bills", light: "#008300", dark: "#0ca30c" },
  { name: "Subscriptions", light: "#6250d6", dark: "#9085e9" },
  { name: "Entertainment", light: "#e34948", dark: "#e66767" },
] as const;
export const OTHER_COLOR = { light: "#a3a29b", dark: "#6b6a64" };

/** Colours for your own categories (and Health etc.), picked by name so each keeps its colour everywhere. */
const EXTRA_COLORS = [
  { light: "#0e9aa7", dark: "#2bb5c1" }, { light: "#b07c2a", dark: "#c99540" }, { light: "#7a5cc4", dark: "#9a80e0" },
  { light: "#c2457a", dark: "#d9669a" }, { light: "#4d8b31", dark: "#6aa84f" }, { light: "#3a6ea5", dark: "#5a8fc8" },
];
export const colorOf = (cat: string, dark: boolean) => {
  let c: { light: string; dark: string } | undefined = CATEGORIES.find((x) => x.name === cat);
  if (!c && cat !== "Other") { let h = 0; for (const ch of cat) h = (h * 31 + ch.charCodeAt(0)) >>> 0; c = EXTRA_COLORS[h % EXTRA_COLORS.length]; }
  c ??= OTHER_COLOR;
  return dark ? c.dark : c.light;
};
/** Built-in category or "Other": only for what friends see (shared stats), so personal category names never leave your account. */
export const displayCategory = (cat: string) => (CATEGORIES.some((c) => c.name === cat) ? cat : "Other");

export type RecurringKind = "Salary" | "EMI" | "SIP" | "FD" | "RD" | "Subscription" | "Bill" | "Rent" | "Saving";
export const RECURRING_KINDS: RecurringKind[] = ["Salary", "EMI", "SIP", "FD", "RD", "Saving", "Subscription", "Bill", "Rent"];

export type Recurring = {
  id?: string;
  name: string;
  kind: RecurringKind;
  type: TxnType;
  category: string;
  amount: number;
  day: number; // day of month it hits (clamped to month length)
  month?: number; // 0-11, only for yearly items
  start: Date;
  tenure?: number; // total months, for EMIs and FD/RD terms
  annualRate?: number; // annual interest rate for loans, FDs and RDs
  loanPrincipal?: number; // original principal, for calculated EMI loans
  institution?: string;
  product?: string;
  compoundingFrequency?: "monthly" | "quarterly" | "half-yearly" | "yearly";
  payoutFrequency?: "maturity" | "monthly" | "quarterly" | "half-yearly" | "yearly";
  maturityAmount?: number;
  maturityDate?: Date;
  maturityInstruction?: "credit" | "renew-principal" | "renew-principal-interest";
  variable?: number; // demo only: +/- fraction, e.g. electricity
  schemeCode?: number; // SIPs: AMFI scheme code, for live NAV
  schemeName?: string;
  unitsHeld?: number; // SIPs: units bought before tracking started
  heldInvested?: number; // …and what they cost
};

export type Goal = { id?: string; name: string; target: number; saved: number };

/** Everything one user owns. */
export type Layout = { order: string[]; hidden: string[] };
/** A holiday: expenses point at it with Txn.tripId. Destination, dates and budget are optional. */
/** createdBy/members are user ids (shared trips); a solo trip has just its creator. */
export type Trip = { id: string; name: string; destination?: string; startsOn?: Date; endsOn?: Date; budget?: number; createdBy?: string; members?: string[] };

export type Book = {
  txns: Txn[]; recurring: Recurring[]; goals: Goal[]; openingBalance: number; started?: boolean; layout?: Layout;
  trips?: Trip[];
  cards?: CreditCard[];
  stockQuotes?: Record<string, { price: number; updatedAt: string }>;
  budgets?: Record<string, number>; // monthly limit per category
  creditScores?: CreditScore[];
  salaryCutoff?: number | null; // salary on/after this day of month counts for the next month (null = off)
  salary?: { salary: number; flexipay: number }; // monthly, from the profile menu ("left to spend")
  customOptions?: CustomOptions; // own categories / modes (per user, every device)
};

/** Custom categories per type ("expense", "income", "invest") and custom payment modes ("mode"). */
export type CustomOptions = Record<string, string[]>;
/** Union of two option sets: trimmed, empty dropped, first spelling kept (case-insensitive), at most 60 names of 80 chars per list. */
export function mergeOptions(a: CustomOptions, b: CustomOptions): CustomOptions {
  const out: CustomOptions = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const seen = new Set<string>(); const list: string[] = [];
    for (const raw of [...(a[k] ?? []), ...(b[k] ?? [])]) {
      const v = String(raw).trim().slice(0, 80);
      if (v && !seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); list.push(v); }
    }
    if (list.length) out[k] = list.slice(0, 60);
  }
  return out;
}

/** Transactions as the month maths should see them: late-month salary moves to the 1st of the next month.
 *  Real dates stay on the stored rows (lists, editing, bank balance). */
export function forMonthMaths(txns: Txn[], cutoff: number | null | undefined): Txn[] {
  if (!cutoff) return txns;
  return txns.map((t) => (t.type === "income" && t.category === "Salary" && t.date.getDate() >= cutoff
    ? { ...t, date: new Date(t.date.getFullYear(), t.date.getMonth() + 1, 1, 0, 1) } : t));
}

/** Type and category follow from the kind, so the form only asks for the kind. */
export function kindDefaults(kind: RecurringKind, name: string): Pick<Recurring, "type" | "category"> {
  if (kind === "Salary") return { type: "income", category: "Salary" };
  if (kind === "SIP" || kind === "FD" || kind === "RD") return { type: "invest", category: kind === "SIP" ? name : kind };
  if (kind === "Saving") return { type: "invest", category: "Savings" }; // to your own savings account: set aside, not spent
  return { type: "expense", category: { EMI: "EMI", Subscription: "Subscriptions", Bill: "Bills", Rent: "Rent" }[kind] };
}

/** Does this transaction pay for that recurring item? By link when present, else by name (older/demo rows). */
export const paysFor = (t: Txn, r: Recurring) =>
  t.recurringId ? t.recurringId === r.id : t.merchant === r.name && t.type === r.type;

export const monthsBetween = (a: Date, b: Date) => (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();

/** The recurring day inside a given month, clamped (31 in Feb → 28/29). */
export const dueIn = (y: number, m: number, day: number) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));

/** Move a calendar date by whole months and clamp its day (31 Jan + 1 month = 28/29 Feb). */
export const maturityOf = (start: Date, months: number, day = start.getDate()) => dueIn(start.getFullYear(), start.getMonth() + months, day);

/** Next credit-card due date, clamped to the current or next month's last day. */
export function nextCardDue(day: number, now: Date) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let due = dueIn(now.getFullYear(), now.getMonth(), day);
  if (due < today) due = dueIn(now.getFullYear(), now.getMonth() + 1, day);
  return due;
}

/** Monthly RRULE that keeps the requested day and falls back to month end in shorter months. */
export const monthlyDayRule = (day: number) => day >= 29
  ? `BYMONTHDAY=${Array.from({ length: 32 - day }, (_, i) => day + i).join(",")},-1;BYSETPOS=1`
  : `BYMONTHDAY=${day}`;

/** Months elapsed since start for this date, or null when the item is not active then. */
export function activeMonth(r: Recurring, d: Date) {
  const n = monthsBetween(r.start, d); // 0 = first month
  if (n < 0 || (r.tenure !== undefined && n >= r.tenure)) return null;
  return n;
}

export function nextDue(r: Recurring, now: Date): Date | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (r.kind === "FD") return r.start >= today ? dueIn(r.start.getFullYear(), r.start.getMonth(), r.day) : null;
  const from = r.start > today ? r.start : today; // items starting far ahead: search from their start
  for (let i = 0; i < 13; i++) {
    const d = dueIn(from.getFullYear(), from.getMonth() + i, r.day);
    if (d < today || (r.month !== undefined && d.getMonth() !== r.month)) continue;
    if (d < r.start) continue;
    return activeMonth(r, d) === null ? null : d; // null = EMI finished
  }
  return null;
}

/** Standard reducing-balance EMI, rounded to paise. A zero-rate loan is principal / months. */
export function calculateEmi(principal: number, annualRate: number, months: number): number {
  if (!(principal > 0) || !(months > 0)) return 0;
  const monthly = annualRate / 1200;
  const payment = monthly === 0 ? principal / months : principal * monthly * (1 + monthly) ** months / ((1 + monthly) ** months - 1);
  return Math.round(payment * 100) / 100;
}

const periodsPerYear = (frequency: Recurring["compoundingFrequency"] = "quarterly") => ({ monthly: 12, quarterly: 4, "half-yearly": 2, yearly: 1 })[frequency];

/** Indicative FD maturity calculator; payout plans send interest out instead of compounding it. */
export function fdMaturity(principal: number, annualRate: number, months: number, frequency: Recurring["compoundingFrequency"] = "quarterly", payout: Recurring["payoutFrequency"] = "maturity"): number {
  if (payout !== "maturity") return Math.round(principal * 100) / 100;
  const periods = periodsPerYear(frequency);
  return Math.round(principal * (1 + annualRate / (100 * periods)) ** (months * periods / 12) * 100) / 100;
}

/** Indicative RD value from month-end installments with the selected annual compounding frequency. */
export function rdMaturity(monthlyDeposit: number, annualRate: number, months: number, frequency: Recurring["compoundingFrequency"] = "quarterly", payout: Recurring["payoutFrequency"] = "maturity"): number {
  if (payout !== "maturity") return Math.round(monthlyDeposit * months * 100) / 100;
  const periods = periodsPerYear(frequency), factor = 1 + annualRate / (100 * periods);
  let value = 0;
  // An RD matures one month after its final installment. The first deposit earns for `months` periods.
  for (let i = 0; i < months; i++) value += monthlyDeposit * factor ** ((months - i) * periods / 12);
  return Math.round(value * 100) / 100;
}

/** Date of the last EMI. */
export const lastEmi = (r: Recurring) => dueIn(r.start.getFullYear(), r.start.getMonth() + (r.tenure ?? 1) - 1, r.day);

/** EMIs paid by `at` (counting that month's if its day has passed). */
export function emisPaid(r: Recurring, at: Date) {
  const n = monthsBetween(r.start, at);
  if (n < 0) return 0;
  const paid = n + (at.getDate() >= dueIn(at.getFullYear(), at.getMonth(), r.day).getDate() ? 1 : 0);
  return Math.min(paid, r.tenure ?? paid);
}


export function demoRecurring(now: Date): Recurring[] {
  const R = (name: string, kind: RecurringKind, amount: number, day: number, ago: number, extra: Partial<Recurring> = {}): Recurring =>
    ({ name, kind, amount, day, start: dueIn(now.getFullYear(), now.getMonth() - ago, day), ...kindDefaults(kind, name), ...extra });
  return [
    R("Salary", "Salary", 125000, 1, 40),
    R("Rent", "Rent", 25000, 5, 40),
    R("Car loan", "EMI", 14500, 5, 20, { tenure: 60 }),
    R("iPhone (no-cost EMI)", "EMI", 6658, 15, 4, { tenure: 12 }),
    // Real AMFI scheme codes, so demo SIPs show live NAV values.
    R("Nifty 50 Index", "SIP", 10000, 7, 30, { schemeCode: 120716, schemeName: "UTI Nifty 50 Index Fund - Direct Plan - Growth" }),
    R("Flexi Cap", "SIP", 5000, 7, 30, { schemeCode: 122639, schemeName: "Parag Parikh Flexi Cap Fund - Direct Plan - Growth" }),
    R("ELSS", "SIP", 3000, 10, 8, { schemeCode: 135781, schemeName: "Mirae Asset ELSS Tax Saver Fund - Direct Plan - Growth" }),
    R("Demo fixed deposit", "FD", 75000, 20, 13, { tenure: 24, annualRate: 7.1 }),
    R("Demo recurring deposit", "RD", 3000, 10, 4, { tenure: 18, annualRate: 6.5 }),
    R("Netflix", "Subscription", 649, 12, 40),
    R("Spotify", "Subscription", 119, 20, 40),
    R("YouTube Premium", "Subscription", 149, 22, 14),
    R("iCloud 200GB", "Subscription", 219, 2, 40),
    R("Amazon Prime (yearly)", "Subscription", 1499, 18, 40, { month: 2 }),
    R("Jio Fiber", "Bill", 1178, 3, 40),
    R("Electricity", "Bill", 1900, 10, 40, { variable: 0.4 }),
    R("Airtel Postpaid", "Bill", 599, 15, 40),
  ];
}

/** Demo budgets sized from the demo's own last month, so the rings look like a real month (Shopping kept tight). */
function demoBudgets(txns: Txn[], now: Date) {
  const a = new Date(now.getFullYear(), now.getMonth() - 1, 1), b = new Date(now.getFullYear(), now.getMonth(), 1);
  const out: Record<string, number> = {};
  for (const cat of ["Food", "Transport", "Shopping", "Entertainment", "Subscriptions", "Bills"]) {
    const spent = txns.reduce((s, t) => (t.type === "expense" && t.category === cat && t.date >= a && t.date < b ? s + expenseAmount(t) : s), 0);
    out[cat] = Math.max(500, Math.round((spent * (cat === "Shopping" ? 0.8 : 1.15)) / 500) * 500);
  }
  return out;
}

export const demoGoals = (): Goal[] => [
  { name: "Emergency fund", target: 600000, saved: 320000 },
  { name: "Goa trip", target: 60000, saved: 41000 },
];

// Seeded RNG so the fake data is the same on every reload.
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Daily = { category: string; merchants: string[]; p: number; min: number; max: number; weekend?: number };

const DAILY: Daily[] = [
  { category: "Food", merchants: ["Swiggy", "Zomato", "Chai Point", "Starbucks", "Domino's", "Pizza Hut"], p: 0.75, min: 120, max: 900, weekend: 1.6 },
  { category: "Food", merchants: ["Blinkit", "BigBasket", "DMart", "Zepto"], p: 0.3, min: 250, max: 2500 },
  { category: "Transport", merchants: ["Uber", "Ola", "Rapido", "Metro"], p: 0.6, min: 40, max: 450 },
  { category: "Transport", merchants: ["HP Petrol", "Indian Oil"], p: 0.08, min: 1000, max: 3000 },
  { category: "Shopping", merchants: ["Amazon", "Myntra", "Flipkart", "Decathlon"], p: 0.14, min: 400, max: 5000 },
  { category: "Entertainment", merchants: ["PVR", "BookMyShow", "Steam"], p: 0.06, min: 250, max: 1500, weekend: 2.5 },
  { category: "Health", merchants: ["Apollo Pharmacy", "Practo", "Cult.fit"], p: 0.05, min: 200, max: 2000 },
];

const MODES: Mode[] = ["UPI", "UPI", "UPI", "Card", "Card", "Cash"];

export function demoBook(now = new Date()): Book {
  const recurring = demoRecurring(now);
  // Card spends go on one demo card; its bill is paid from the bank on the 10th of the next month.
  const DEMO_CARD = "Demo Card";
  const txns = generateFakeData(now, recurring).map((t) => (t.mode === "Card" && t.type === "expense" ? { ...t, account: DEMO_CARD } : t));
  // Fake current-cycle spend uses most of the HDFC Swiggy app cashback cap,
  // so the live preview demonstrates a cap-aware recommendation on the next purchase.
  const capDemoDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 5, 12);
  txns.push({ id: "demo-swiggy-cap", date: capDemoDate, amount: 14500, type: "expense", category: "Food", merchant: "Swiggy", mode: "Card", account: "HDFC Swiggy" });
  // Clearly synthetic stock lots and quotes for the local preview portfolio.
  const buyDate = (monthsAgo: number, day = 12) => new Date(now.getFullYear(), now.getMonth() - monthsAgo, day, 12);
  txns.push(
    { id: "demo-stock-reliance-1", date: buyDate(9), amount: 25000, type: "invest", category: "Stocks", merchant: "Reliance Industries", mode: "NetBanking", stockSymbol: "NSE:RELIANCE", stockQuantity: 20, stockUnitPrice: 1250 },
    { id: "demo-stock-reliance-2", date: buyDate(4, 18), amount: 12800, type: "invest", category: "Stocks", merchant: "Reliance Industries", mode: "NetBanking", stockSymbol: "NSE:RELIANCE", stockQuantity: 10, stockUnitPrice: 1280 },
    { id: "demo-stock-tcs-1", date: buyDate(6, 8), amount: 18000, type: "invest", category: "Stocks", merchant: "Tata Consultancy Services", mode: "NetBanking", stockSymbol: "NSE:TCS", stockQuantity: 5, stockUnitPrice: 3600 },
  );
  const byMonth = new Map<string, number>();
  for (const t of txns) if (t.account === DEMO_CARD) byMonth.set(`${t.date.getFullYear()}-${t.date.getMonth()}`, (byMonth.get(`${t.date.getFullYear()}-${t.date.getMonth()}`) ?? 0) + t.amount);
  for (const [k, amt] of byMonth) {
    const [y, m] = k.split("-").map(Number);
    const paidOn = new Date(y, m + 1, 10, 10);
    if (paidOn <= now) txns.push({ id: `bill${k}`, date: paidOn, amount: Math.round(amt), type: "transfer", category: "Card bill", merchant: `${DEMO_CARD} bill`, mode: "NetBanking", account: DEMO_CARD });
  }
  // One split dinner, so "Friends owe you" has something to show.
  const dinner = new Date(now.getFullYear(), now.getMonth(), Math.max(1, now.getDate() - 3), 21);
  txns.push({ id: "split1", date: dinner, amount: 1200, type: "expense", category: "Food", merchant: "Toit", mode: "UPI",
    split: [{ name: "Neha", amount: 1200, settled: false }, { name: "Kunal", amount: 1200, settled: false }] });
  // A Goa trip last month (trip page + "Trip: Goa" slice) and a few tags (dashboard filter).
  const tripDay = (d: number) => new Date(now.getFullYear(), now.getMonth() - 1, 12 + d, 13);
  const trips: Trip[] = [{ id: "trip1", name: "Goa", destination: "North Goa", startsOn: tripDay(0), endsOn: tripDay(3), budget: 30000, createdBy: "me", members: ["me", "riya"] }];
  ([[0, 9800, "Stay", "Airbnb Anjuna", "stay"], [0, 6400, "Transport", "IndiGo", "flight"], [1, 1850, "Food", "Britto's"], [2, 2200, "Entertainment", "Scuba Goa"], [3, 1400, "Transport", "Scooter rental"]] as const)
    .forEach(([d, amount, category, merchant, tag], i) => txns.push({ id: `trip1-${i}`, date: tripDay(d), amount, type: "expense", category, merchant, mode: "UPI", tripId: "trip1", tags: tag ? ["goa", tag] : ["goa"] }));
  for (const t of txns) if (t.type === "expense" && /uber|ola/i.test(t.merchant) && t.date.getDay() % 6) t.tags = ["office"];
  const monthsBack = (n: number) => new Date(now.getFullYear(), now.getMonth() - n, 5).toLocaleDateString("en-CA");
  return {
    txns, recurring, goals: demoGoals(), openingBalance: 150000, salaryCutoff: DEFAULT_SALARY_CUTOFF, trips,
    cards: [
      { name: DEMO_CARD, limit: 200000, dueDay: 10, statementDay: 22, rewards: { base: 1, bonus: [{ match: "amazon|flipkart", rate: 5 }] } },
      // Brochure-backed demo card to make the cap-aware recommendation visible in preview.
      { name: "HDFC Swiggy", limit: 150000, dueDay: 5, statementDay: 18 },
    ],
    stockQuotes: { "NSE:RELIANCE": { price: 1420, updatedAt: now.toISOString() }, "NSE:TCS": { price: 3850, updatedAt: now.toISOString() } },
    budgets: demoBudgets(txns, now),
    creditScores: [{ date: monthsBack(5), score: 742, bureau: "CIBIL" }, { date: monthsBack(3), score: 751, bureau: "CIBIL" }, { date: monthsBack(1), score: 763, bureau: "CIBIL" }],
  };
}

function generateFakeData(now: Date, recurring: Recurring[], days = 760): Txn[] {
  const r = rng(42);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const out: Txn[] = [];
  const add = (date: Date, amount: number, type: TxnType, category: string, merchant: string, mode: Mode) => {
    if (date <= now) out.push({ id: `t${out.length}`, date, amount: Math.round(amount), type, category, merchant, mode });
  };

  for (let i = days; i >= 0; i--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const festive = day.getMonth() === 9 || day.getMonth() === 10; // Oct-Nov sales
    const yearsAgo = i / 365;
    const at = (h: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, Math.floor(r() * 60));

    for (const d of DAILY) {
      let p = d.p * (weekend ? (d.weekend ?? 1) : 1);
      if (festive && d.category === "Shopping") p *= 2.2;
      while (p > 0) {
        if (r() < Math.min(p, 1)) {
          const amt = (d.min + r() * (d.max - d.min)) * (1 - 0.06 * yearsAgo);
          add(at(8 + Math.floor(r() * 15)), amt, "expense", d.category, pick(d.merchants), pick(MODES));
        }
        p -= 1;
      }
    }

    for (const rec of recurring) {
      if (day.getTime() !== dueIn(day.getFullYear(), day.getMonth(), rec.day).getTime()) continue;
      if (rec.kind === "FD" && (day.getFullYear() !== rec.start.getFullYear() || day.getMonth() !== rec.start.getMonth())) continue;
      if ((rec.month !== undefined && day.getMonth() !== rec.month) || activeMonth(rec, day) === null) continue;
      const raise = rec.kind === "Salary" && yearsAgo > 1 ? 0.88 : 1; // last appraisal ~1y ago
      const jitter = rec.variable ? 1 + (r() * 2 - 1) * rec.variable : 1;
      add(at(9), rec.amount * raise * jitter, rec.type, rec.category, rec.name, "AutoPay");
    }

    if (r() < 0.02) add(at(18), 5000 + r() * 15000, "income", "Freelance", "Client project", "NetBanking");
  }
  return out;
}

/** Statement imports still in the book, newest first: one entry per import with its file name, row count and date span. */
export function importBatches(txns: Txn[]) {
  const by = new Map<string, { id: string; label: string; count: number; from: Date; to: Date }>();
  for (const t of txns) {
    if (!t.importId) continue;
    const b = by.get(t.importId);
    if (!b) by.set(t.importId, { id: t.importId, label: t.importLabel || "Statement", count: 1, from: t.date, to: t.date });
    else { b.count++; if (t.date < b.from) b.from = t.date; if (t.date > b.to) b.to = t.date; }
  }
  return [...by.values()].sort((a, b) => b.to.getTime() - a.to.getTime());
}

/** "Goa trip, Food" → ["goa trip", "food"]: trimmed, lowercased, no "#", no duplicates, at most 12. */
export const cleanTags = (text: string | string[]) =>
  [...new Set((Array.isArray(text) ? text : text.split(",")).map((t) => t.trim().replace(/^#+/, "").toLowerCase().slice(0, 30)).filter(Boolean))].slice(0, 12); // 12 × 30 chars fits the DB cap (400)

/** Dashboard tag filter: keep rows having every "only" tag and none of the "hide" tags. */
export const filterByTags = (txns: Txn[], only: string[], hide: string[]) =>
  !only.length && !hide.length ? txns : txns.filter((t) => only.every((x) => t.tags?.includes(x)) && !hide.some((x) => t.tags?.includes(x)));
