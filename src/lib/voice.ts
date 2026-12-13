/**
 * Voice entry: turns what Gemini understood ("intent") into the same writes the app makes by hand, plus a confirm label
 * and the ops that undo it. Pure logic, no network (server: app/api/voice/route.ts; DB: migration 20261213010000_voice.sql).
 * Rules: every expense action follows the app exactly (GLOSSARY.md: Voice entry). Expenses only.
 */
import { CATEGORIES, cleanTags, mergeOptions, type CreditCard, type CustomOptions, type Recurring, type SplitShare, type Trip, type Txn } from "./data";
import { fromTxn } from "./rows";
import { dueItems, paidAt } from "./due";
import { bestCardForSpend } from "./cards";
import { friendBalances, guessPlan, money, partialSettleItems, planShares, r2, settleAllItems, type Plan, type Settle } from "./splits";
import type { SharedSplit, Social } from "./social";
import { DAY } from "./dates";

// ---------- what Gemini returns ----------
export type Who = { name: string; amount?: number | null };
export type Fields = {
  amount?: number | null; merchant?: string | null; category?: string | null; mode?: string | null; card?: string | null;
  date?: string | null; tags?: string[] | null; trip?: string | null; justMine?: boolean | null;
  split?: { people: Who[]; payer?: string | null; plan?: Plan | null } | null;
};
export type Intent = Fields & {
  action: "add" | "edit" | "delete" | "settle" | "mark_paid" | "undo" | "unclear";
  target?: { merchant?: string | null; amount?: number | null; date?: string | null; category?: string | null; last?: boolean | null } | null;
  settle?: { friend: string; amount?: number | null; direction?: "they_paid_me" | "i_paid_them" | null; split?: string | null } | null;
  bill?: string | null;
};

// ---------- what the DB applies (voice_write) ----------
export type Op =
  | { op: "txn_insert" | "txn_update"; row: ReturnType<typeof fromTxn> }
  | { op: "txn_delete"; id: string }
  | { op: "save_split"; args: { p_id: string | null; p_payer: string; p_total: number; p_date: string; p_merchant: string; p_category: string; p_shares: { user_id: string; amount: number }[]; p_trip: string | null } }
  | { op: "split_payment"; split_id: string; mode: string; account: string | null }
  | { op: "delete_split"; id: string }
  | { op: "settle"; items: { split_id: string; user_id: string; settled: number }[] }
  | { op: "profile"; cards?: CreditCard[]; custom_options?: CustomOptions };
export type Choice = { label: string; ops: Op[]; undo: Op[] | null };
export type Result = { choices: Choice[] } | { error: string };

/** Everything voice may know about the user, in the app's own types. */
export type Ctx = {
  me: string; now: Date; txns: Txn[]; recurring: Recurring[]; cards: CreditCard[]; custom: CustomOptions; trips: Trip[];
  social: Social; lastUndo: Op[] | null;
};

export const NEW_SPLIT = "$new_split";
export const MODES = ["UPI", "Card", "DebitCard", "Cash", "NetBanking", "AutoPay"];
const BUILTIN = [...CATEGORIES.map((c) => c.name), "Health", "Other"];
const MIXED = "Split with linked friends or with name-only friends, not both in one split.";
const SEARCH_DAYS = 60;

const norm = (s: string) => s.trim().toLowerCase();
const fail = (error: string): Result => ({ error });
const dayLabel = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** Picker lists exactly like the app: built-ins + own custom + names already on saved rows. */
export function pickList(ctx: Ctx, list: "expense" | "mode"): string[] {
  const base = list === "mode" ? MODES : BUILTIN;
  const used = ctx.txns.filter((t) => list === "mode" || t.type === "expense").map((t) => (list === "mode" ? t.mode : t.category));
  return mergeOptions({ x: [...base, ...(ctx.custom[list] ?? []), ...used] }, {}).x ?? base;
}
const findIn = (list: string[], name?: string | null) => (name ? list.find((x) => norm(x) === norm(name)) : undefined);

/** "2026-12-12" → that day at the current time of day (the app's rule for new rows); null → now. */
export function dayAt(ymd: string | null | undefined, now: Date, keep?: Date): Date | null {
  if (!ymd) return keep ?? now;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const t = keep ?? now;
  const d = new Date(+m[1], +m[2] - 1, +m[3], t.getHours(), t.getMinutes(), t.getSeconds());
  return d.getMonth() === +m[2] - 1 ? d : null;
}

// ---------- people ----------
type People = { kind: "none" } | { kind: "linked"; ids: string[]; payer: string } | { kind: "names"; names: string[]; fresh: string[] };
function nameOnlyNames(ctx: Ctx) {
  return [...new Set(ctx.txns.flatMap((t) => t.split?.map((s) => s.name) ?? []))];
}
function resolvePeople(ctx: Ctx, people: Who[], payer?: string | null): People | { error: string } {
  const linked: string[] = [], names: string[] = [], fresh: string[] = [];
  const known = nameOnlyNames(ctx);
  for (const p of people) {
    const f = ctx.social.friends.find((x) => norm(x.name) === norm(p.name));
    if (f) { if (!linked.includes(f.id)) linked.push(f.id); continue; }
    const n = known.find((x) => norm(x) === norm(p.name)) ?? p.name.trim();
    if (!n || names.some((x) => norm(x) === norm(n))) continue;
    names.push(n);
    if (!known.some((x) => norm(x) === norm(n))) fresh.push(n);
  }
  if (linked.length && names.length) return { error: MIXED };
  const payerName = payer && !["me", "i", "myself"].includes(norm(payer)) ? payer : null;
  if (names.length) {
    if (payerName) return { error: `${payerName} isn't on the app, so only you can be the payer.` };
    return { kind: "names", names, fresh };
  }
  if (!linked.length) return payerName ? { error: `${payerName} isn't one of your friends on the app.` } : { kind: "none" };
  let payerId = ctx.me;
  if (payerName) {
    const f = ctx.social.friends.find((x) => norm(x.name) === norm(payerName));
    if (!f || !linked.includes(f.id)) return { error: `${payerName} must be in the split to be the payer.` };
    payerId = f.id;
  }
  return { kind: "linked", ids: [ctx.me, ...linked], payer: payerId };
}
const nameOf = (ctx: Ctx, id: string) => (id === ctx.me ? "You" : ctx.social.names[id] ?? ctx.social.friends.find((f) => f.id === id)?.name ?? "Friend");

/** Shares for a split: plan + spoken amounts per person (keyed by user id or name). */
function shares(total: number, ids: string[], payer: string, plan: Plan | null | undefined, spoken: Who[], idOf: (name: string) => string | undefined) {
  const typed = spoken.filter((w) => w.amount != null);
  if (!typed.length) return planShares(total, ids, payer, plan === "full" && ids.length === 2 ? "full" : "equal");
  // custom: people with a spoken amount get it; the rest (you included) share what's left equally
  const custom: Record<string, string> = {};
  for (const w of typed) { const id = idOf(w.name); if (id) custom[id] = String(w.amount); }
  const left = r2(total - Object.values(custom).reduce((a, v) => a + Number(v), 0));
  const rest = ids.filter((id) => custom[id] === undefined);
  if (rest.length) {
    const each = Math.floor((left * 100) / rest.length) / 100;
    rest.forEach((id, k) => { custom[id] = String(k === 0 ? r2(left - each * (rest.length - 1)) : each); });
  }
  return planShares(total, ids, payer, "custom", custom);
}

// ---------- building an expense from fields ----------
type Draft = { label: string[]; profile: { cards?: CreditCard[]; custom?: CustomOptions } };
function resolveCategory(ctx: Ctx, f: Fields, d: Draft, fallback = "Other") {
  if (!f.category) return fallback;
  const hit = findIn(pickList(ctx, "expense"), f.category);
  if (hit) return hit;
  const name = f.category.trim().slice(0, 80);
  d.profile.custom = mergeOptions(d.profile.custom ?? ctx.custom, { expense: [name] });
  d.label.push(`new category ${name}`);
  return name;
}
function resolvePay(ctx: Ctx, f: Fields, d: Draft, fallback: { mode: string; account?: string }) {
  if (f.card) {
    const card = ctx.cards.find((c) => norm(c.name) === norm(f.card!)) ?? d.profile.cards?.find((c) => norm(c.name) === norm(f.card!));
    if (card) return { mode: "Card", account: card.name };
    const name = f.card.trim().slice(0, 120);
    d.profile.cards = [...(d.profile.cards ?? ctx.cards), { name }];
    d.label.push(`new card ${name}`);
    return { mode: "Card", account: name };
  }
  if (!f.mode) return fallback;
  const hit = findIn(pickList(ctx, "mode"), f.mode);
  if (hit === "Card") return ctx.cards[0] ? { mode: "Card", account: ctx.cards[0].name } : { error: "Which card? Say its name." };
  if (hit) return { mode: hit };
  const name = f.mode.trim().slice(0, 80);
  d.profile.custom = mergeOptions(d.profile.custom ?? ctx.custom, { mode: [name] });
  d.label.push(`new mode ${name}`);
  return { mode: name };
}
function resolveTrip(ctx: Ctx, name?: string | null) {
  return name ? ctx.trips.find((t) => norm(t.name) === norm(name) || norm(t.name).startsWith(norm(name))) : undefined;
}
const profileOps = (d: Draft): Op[] => (d.profile.cards || d.profile.custom ? [{ op: "profile", cards: d.profile.cards, custom_options: d.profile.custom }] : []);
const payLabel = (p: { mode: string; account?: string }) => p.account ?? p.mode;

function cardHint(ctx: Ctx, pay: { mode: string; account?: string }, merchant: string, category: string, amount: number, date: Date, ignore?: string) {
  if (pay.mode !== "Card" || !pay.account) return null;
  const best = bestCardForSpend(ctx.cards, ctx.txns, merchant, category, amount, date, ignore);
  const mine = ctx.cards.find((c) => c.name === pay.account);
  const mineBest = mine ? bestCardForSpend([mine], ctx.txns, merchant, category, amount, date, ignore) : null;
  return best && best.card !== pay.account && best.reward > (mineBest?.reward ?? 0) ? `💡 ${best.card}: about ${money(best.reward)} back` : null;
}

function splitArgs(id: string | null, payer: string, total: number, date: Date, merchant: string, category: string, sh: { userId: string; amount: number }[], trip?: string): Extract<Op, { op: "save_split" }>["args"] {
  return { p_id: id, p_payer: payer, p_total: r2(total), p_date: date.toISOString(), p_merchant: merchant, p_category: category, p_shares: sh.map((s) => ({ user_id: s.userId, amount: s.amount })), p_trip: trip ?? null };
}
const splitLine = (ctx: Ctx, payer: string, sh: { userId: string; amount: number }[]) =>
  payer === ctx.me ? sh.filter((s) => s.userId !== ctx.me && s.amount > 0).map((s) => `${nameOf(ctx, s.userId)} owes ${money(s.amount)}`).join(", ")
    : `${nameOf(ctx, payer)} paid, you owe ${money(sh.find((s) => s.userId === ctx.me)?.amount ?? 0)}`;

// ---------- add ----------
export function planAdd(ctx: Ctx, f: Fields): Result {
  const total = f.amount ?? NaN;
  if (!(total >= 0.01 && total < 1e10)) return fail("Say the amount, like “spent 250 on lunch”.");
  const date = dayAt(f.date, ctx.now);
  if (!date) return fail("I didn't get the date. Try again.");
  const d: Draft = { label: [], profile: {} };
  const category = resolveCategory(ctx, f, d);
  const merchant = (f.merchant?.trim() || category).slice(0, 200);
  const trip = resolveTrip(ctx, f.trip);
  if (f.trip && !trip) return fail(`No trip called ${f.trip}.`);
  // naming a trip with friends on it splits with all of them, like the app (unless "just mine")
  let people = f.split?.people ?? [];
  if (!people.length && trip && !f.justMine) people = (trip.members ?? []).filter((id) => id !== ctx.me).map((id) => ({ name: nameOf(ctx, id) }));
  const who = resolvePeople(ctx, people, f.split?.payer);
  if ("error" in who) return fail(who.error);
  const pay = resolvePay(ctx, f, d, { mode: "UPI" });
  if ("error" in pay) return fail(pay.error!);
  const tags = cleanTags(f.tags ?? []);
  const when = dayLabel(date), extra = () => [...(trip ? [`trip ${trip.name}`] : []), ...d.label];

  if (who.kind === "linked") {
    const plan = shares(total, who.ids, who.payer, f.split?.plan, people, (n) => (norm(n) === "me" ? ctx.me : ctx.social.friends.find((x) => norm(x.name) === norm(n))?.id));
    if (plan.error) return fail(plan.error);
    const ops: Op[] = [...profileOps(d), { op: "save_split", args: splitArgs(null, who.payer, total, date, merchant, category, plan.shares, trip?.id) }];
    if (who.payer === ctx.me) ops.push({ op: "split_payment", split_id: NEW_SPLIT, mode: pay.mode, account: pay.account ?? null });
    const hint = who.payer === ctx.me ? cardHint(ctx, pay, merchant, category, total, date) : null;
    const label = [`Add ${money(total)} ${merchant}`, category, who.payer === ctx.me ? payLabel(pay) : null, when, splitLine(ctx, who.payer, plan.shares), ...extra(), hint].filter(Boolean).join(" · ");
    return { choices: [{ label, ops, undo: [{ op: "delete_split", id: NEW_SPLIT }] }] };
  }

  let amount = total, split: SplitShare[] | undefined;
  if (who.kind === "names") {
    const ids = ["me", ...who.names];
    const plan = shares(total, ids, "me", f.split?.plan === "full" ? "equal" : f.split?.plan, people, (n) => (norm(n) === "me" ? "me" : who.names.find((x) => norm(x) === norm(n))));
    if (plan.error) return fail(plan.error);
    amount = plan.shares.find((s) => s.userId === "me")!.amount;
    if (!(amount > 0)) return fail("With name-only friends your share must be more than ₹0. Link them as friends to record a bill they owe in full.");
    split = plan.shares.filter((s) => s.userId !== "me").map((s) => ({ name: s.userId, amount: s.amount, settled: false }));
  }
  const txn: Txn = { id: crypto.randomUUID(), date, amount, type: "expense", category, merchant, mode: pay.mode, account: pay.mode === "Card" ? pay.account : undefined,
    split, tags: tags.length ? tags : undefined, tripId: trip?.id };
  const hint = cardHint(ctx, pay, merchant, category, total, date);
  const splitText = split?.map((s) => `${s.name}${who.kind === "names" && who.fresh.includes(s.name) ? " (new)" : ""} owes ${money(s.amount)}`).join(", ");
  const label = [`Add ${money(total)} ${merchant}`, category, payLabel(pay), when, splitText, tags.length ? `#${tags.join(" #")}` : null, ...extra(), hint].filter(Boolean).join(" · ");
  return { choices: [{ label, ops: [...profileOps(d), { op: "txn_insert", row: fromTxn(txn) }], undo: [{ op: "txn_delete", id: txn.id }] }] };
}

// ---------- finding an existing expense ----------
type Found = { kind: "own"; txn: Txn } | { kind: "shared"; split: SharedSplit };
function candidates(ctx: Ctx, t: NonNullable<Intent["target"]>): Found[] {
  const since = ctx.now.getTime() - SEARCH_DAYS * DAY;
  const day = t.date ? dayAt(t.date, ctx.now) : null;
  const sameDay = (d: Date) => !day || d.toDateString() === day.toDateString();
  const near = (a: number) => t.amount == null || Math.abs(a - t.amount) <= Math.max(1, t.amount * 0.02);
  const named = (m: string, c: string) => (!t.merchant || norm(m).includes(norm(t.merchant)) || norm(t.merchant).includes(norm(m))) && (!t.category || norm(c) === norm(t.category));
  const own: (Found & { at: number })[] = ctx.txns
    .filter((x) => x.type === "expense" && x.date.getTime() >= since && sameDay(x.date) && named(x.merchant, x.category) && (near(x.amount) || near(x.amount + (x.split ?? []).reduce((a, s) => a + s.amount, 0))))
    .map((txn) => ({ kind: "own", txn, at: (txn as Txn & { createdAt?: Date }).createdAt?.getTime() ?? txn.date.getTime() }));
  const shared: (Found & { at: number })[] = ctx.social.splits
    .filter((s) => s.date.getTime() >= since && sameDay(s.date) && named(s.merchant, s.category) && (near(s.total) || near(s.shares.find((x) => x.userId === ctx.me)?.amount ?? -1)))
    .map((split) => ({ kind: "shared", split, at: split.date.getTime() }));
  const all = [...own, ...shared].sort((a, b) => b.at - a.at);
  return (t.last ? all.slice(0, 1) : all.slice(0, 5)).map(({ at: _at, ...f }) => f as Found); // eslint-disable-line @typescript-eslint/no-unused-vars
}
const describe = (ctx: Ctx, f: Found) => f.kind === "own"
  ? `${money(f.txn.amount + (f.txn.split ?? []).reduce((a, s) => a + s.amount, 0))} ${f.txn.merchant} (${dayLabel(f.txn.date)})`
  : `${money(f.split.total)} ${f.split.merchant} with ${f.split.shares.filter((s) => s.userId !== ctx.me).map((s) => nameOf(ctx, s.userId)).join(", ")} (${dayLabel(f.split.date)})`;
const restoreSplit = (s: SharedSplit, id: string | null): Op[] => [
  { op: "save_split", args: splitArgs(id, s.payer, s.total, s.date, s.merchant, s.category, s.shares, s.tripId) },
  ...(s.mine ? [{ op: "split_payment", split_id: id ?? NEW_SPLIT, mode: s.mine.mode, account: s.mine.account ?? null } as Op] : []),
  ...(s.shares.some((x) => x.settled > 0 && x.userId !== s.payer) ? [{ op: "settle", items: s.shares.filter((x) => x.userId !== s.payer).map((x) => ({ split_id: id ?? NEW_SPLIT, user_id: x.userId, settled: x.settled })) } as Op] : []),
];

// ---------- delete ----------
export function planDelete(ctx: Ctx, intent: Intent): Result {
  const found = candidates(ctx, intent.target ?? { last: true });
  if (!found.length) return fail("I couldn't find that expense in the last 60 days.");
  return { choices: found.map((f) => f.kind === "own"
    ? { label: `Delete ${describe(ctx, f)}`, ops: [{ op: "txn_delete", id: f.txn.id }], undo: [{ op: "txn_insert", row: fromTxn(f.txn) }] }
    : { label: `Delete ${describe(ctx, f)}`, ops: [{ op: "delete_split", id: f.split.id }], undo: restoreSplit(f.split, null) }) };
}

// ---------- edit ----------
export function planEdit(ctx: Ctx, intent: Intent): Result {
  const found = candidates(ctx, intent.target ?? { last: true });
  if (!found.length) return fail("I couldn't find that expense in the last 60 days.");
  const choices: Choice[] = [];
  let lastError = "";
  for (const f of found) {
    const r = f.kind === "own" ? editOwn(ctx, f.txn, intent) : editShared(ctx, f.split, intent);
    if ("error" in r) lastError = r.error; else choices.push({ ...r, label: `Change ${describe(ctx, f)}: ${r.label}` });
  }
  return choices.length ? { choices } : fail(lastError);
}

function editOwn(ctx: Ctx, old: Txn, f: Fields): Choice | { error: string } {
  const d: Draft = { label: [], profile: {} };
  const date = dayAt(f.date, ctx.now, old.date);
  if (!date) return { error: "I didn't get the date. Try again." };
  const category = f.category ? resolveCategory(ctx, f, d, old.category) : old.category;
  const merchant = (f.merchant?.trim() || old.merchant).slice(0, 200);
  const pay = f.card || f.mode ? resolvePay(ctx, f, d, { mode: old.mode, account: old.account }) : { mode: old.mode, account: old.account };
  if ("error" in pay) return { error: pay.error! };
  const trip = f.trip === "none" ? undefined : f.trip ? resolveTrip(ctx, f.trip) : ctx.trips.find((t) => t.id === old.tripId);
  if (f.trip && f.trip !== "none" && !trip) return { error: `No trip called ${f.trip}.` };
  const oldTotal = old.amount + (old.split ?? []).reduce((a, s) => a + s.amount, 0);
  const total = f.amount ?? oldTotal;
  const changes = [f.amount != null && `amount ${money(total)}`, f.category && category, f.merchant && merchant, (f.card || f.mode) && payLabel(pay), f.date && dayLabel(date), f.trip && (trip ? `trip ${trip.name}` : "no trip")].filter(Boolean) as string[];

  // split people: new list if spoken, else the same name-only people
  const spoken = f.split?.people;
  const who = spoken?.length ? resolvePeople(ctx, spoken, f.split?.payer) : old.split?.length ? { kind: "names" as const, names: old.split.map((s) => s.name), fresh: [] } : { kind: "none" as const };
  if ("error" in who) return { error: who.error };
  if (who.kind === "linked") {
    // own row → shared split: create it, then remove the row (the app's edit-into-split)
    const plan = shares(total, who.ids, who.payer, f.split?.plan, spoken ?? [], (n) => (norm(n) === "me" ? ctx.me : ctx.social.friends.find((x) => norm(x.name) === norm(n))?.id));
    if (plan.error) return { error: plan.error };
    const ops: Op[] = [...profileOps(d), { op: "save_split", args: splitArgs(null, who.payer, total, date, merchant, category, plan.shares, trip?.id) }];
    if (who.payer === ctx.me) ops.push({ op: "split_payment", split_id: NEW_SPLIT, mode: pay.mode, account: pay.mode === "Card" ? pay.account ?? null : null });
    ops.push({ op: "txn_delete", id: old.id });
    return { label: [...changes, splitLine(ctx, who.payer, plan.shares), ...d.label].join(" · "), ops, undo: [{ op: "delete_split", id: NEW_SPLIT }, { op: "txn_insert", row: fromTxn(old) }] };
  }
  let amount = total, split: SplitShare[] | undefined;
  if (who.kind === "names") {
    const ids = ["me", ...who.names];
    const prev = old.split?.length ? guessPlan(oldTotal, [{ userId: "me", amount: old.amount }, ...old.split.map((s) => ({ userId: s.name, amount: s.amount }))], "me").plan : "equal";
    const plan = spoken?.length || prev !== "custom" || f.amount == null
      ? shares(total, ids, "me", "equal", spoken ?? (prev === "custom" && f.amount == null ? [...old.split!.map((s) => ({ name: s.name, amount: s.amount }))] : []), (n) => (norm(n) === "me" ? "me" : who.names.find((x) => norm(x) === norm(n))))
      : { shares: [], error: "That split has custom shares: say each person's amount too." };
    if (plan.error) return { error: plan.error };
    amount = plan.shares.find((s) => s.userId === "me")!.amount;
    if (!(amount > 0)) return { error: "With name-only friends your share must be more than ₹0. Link them as friends to record a bill they owe in full." };
    split = plan.shares.filter((s) => s.userId !== "me").map((s) => ({ name: s.userId, amount: s.amount, settled: old.split?.find((o) => o.name === s.userId)?.settled ?? false }));
    if (spoken?.length) changes.push(split.map((s) => `${s.name} owes ${money(s.amount)}`).join(", "));
  }
  const tags = f.tags ? cleanTags(f.tags) : old.tags;
  if (f.tags) changes.push(`#${(tags ?? []).join(" #")}`);
  if (!changes.length) return { error: "What should change? Say the new amount, card, date, trip or split." };
  const next: Txn = { ...old, date, amount, category, merchant, mode: pay.mode, account: pay.mode === "Card" ? pay.account : undefined, split, tags: tags?.length ? tags : undefined, tripId: trip?.id };
  return { label: [...changes, ...d.label].join(" · "), ops: [...profileOps(d), { op: "txn_update", row: fromTxn(next) }], undo: [{ op: "txn_update", row: fromTxn(old) }] };
}

function editShared(ctx: Ctx, s: SharedSplit, f: Fields): Choice | { error: string } {
  if (f.split?.people?.length) {
    const ids = new Set(s.shares.map((x) => x.userId));
    const who = resolvePeople(ctx, f.split.people, f.split.payer);
    if (!("error" in who) && who.kind === "linked" && who.ids.some((id) => !ids.has(id))) return { error: "People can't be added to or removed from a shared split. Delete it and add it again." };
  }
  const d: Draft = { label: [], profile: {} };
  const date = dayAt(f.date, ctx.now, s.date);
  if (!date) return { error: "I didn't get the date. Try again." };
  const category = f.category ? resolveCategory(ctx, f, d, s.category) : s.category;
  const merchant = (f.merchant?.trim() || s.merchant).slice(0, 200);
  const trip = f.trip === "none" ? undefined : f.trip ? resolveTrip(ctx, f.trip) : ctx.trips.find((t) => t.id === s.tripId);
  if (f.trip && f.trip !== "none" && !trip) return { error: `No trip called ${f.trip}.` };
  const total = f.amount ?? s.total;
  let payer = s.payer;
  if (f.split?.payer) {
    const p = ["me", "i", "myself"].includes(norm(f.split.payer)) ? ctx.me : ctx.social.friends.find((x) => norm(x.name) === norm(f.split!.payer!))?.id;
    if (!p || !s.shares.some((x) => x.userId === p)) return { error: `${f.split.payer} isn't in that split.` };
    payer = p;
  }
  const ids = s.shares.map((x) => x.userId);
  const spoken = (f.split?.people ?? []).filter((w) => w.amount != null);
  const prev = guessPlan(s.total, s.shares, s.payer);
  const plan = spoken.length || f.split?.plan
    ? shares(total, ids, payer, f.split?.plan, spoken, (n) => (norm(n) === "me" ? ctx.me : ctx.social.friends.find((x) => norm(x.name) === norm(n))?.id))
    : prev.plan === "custom" && total !== s.total ? { shares: [], error: "That split has custom shares: say each person's amount too." }
      : prev.plan === "custom" ? { shares: s.shares.map((x) => ({ userId: x.userId, amount: x.amount })) } : planShares(total, ids, payer, prev.plan);
  if (plan.error) return { error: plan.error };
  const pay = f.card || f.mode ? resolvePay(ctx, f, d, { mode: s.mine?.mode ?? "UPI", account: s.mine?.account }) : null;
  if (pay && "error" in pay) return { error: pay.error! };
  if (pay && payer !== ctx.me) return { error: "Only the payer records how they paid." };
  const changes = [f.amount != null && `total ${money(total)}`, f.category && category, f.merchant && merchant, f.date && dayLabel(date), f.trip && (trip ? `trip ${trip.name}` : "no trip"),
    payer !== s.payer && `${nameOf(ctx, payer)} paid`, (spoken.length || f.split?.plan || f.amount != null || payer !== s.payer) && splitLine(ctx, payer, plan.shares), pay && payLabel(pay)].filter(Boolean) as string[];
  if (!changes.length) return { error: "What should change? Say the new amount, date, trip, payer or shares." };
  const ops: Op[] = [...profileOps(d), { op: "save_split", args: splitArgs(s.id, payer, total, date, merchant, category, plan.shares, trip?.id) }];
  if (pay) ops.push({ op: "split_payment", split_id: s.id, mode: pay.mode, account: pay.mode === "Card" ? pay.account ?? null : null });
  return { label: [...changes, ...d.label].join(" · "), ops, undo: restoreSplit(s, s.id) };
}

// ---------- settle ----------
export function planSettle(ctx: Ctx, intent: Intent): Result {
  const s = intent.settle;
  if (!s?.friend) return fail("Who settled? Say “Riya paid me back 450”.");
  const friend = ctx.social.friends.find((x) => norm(x.name) === norm(s.friend));
  if (friend) {
    const before = (items: Settle[]) => items.map((i) => ({ split_id: i.splitId, user_id: i.userId, settled: ctx.social.splits.find((x) => x.id === i.splitId)!.shares.find((x) => x.userId === i.userId)!.settled }));
    const toOps = (items: Settle[]) => items.map((i) => ({ split_id: i.splitId, user_id: i.userId, settled: i.settled }));
    let items: Settle[];
    if (s.split) {
      const sp = ctx.social.splits.find((x) => norm(x.merchant).includes(norm(s.split!)) && x.shares.some((y) => y.userId === friend.id));
      if (!sp) return fail(`No split “${s.split}” with ${friend.name}.`);
      const debtor = sp.payer === ctx.me ? friend.id : ctx.me, sh = sp.shares.find((x) => x.userId === debtor);
      if (!sh || sh.amount - sh.settled <= 0) return fail("That one is already settled.");
      items = [{ splitId: sp.id, userId: debtor, settled: sh.amount }];
    } else {
      const b = friendBalances(ctx.social).find((x) => x.id === friend.id);
      if (!b || b.net === 0) return fail("Nothing to settle");
      if (s.direction === "they_paid_me" && b.net < 0) return fail(`${friend.name} doesn't owe you: you owe ${friend.name} ${money(-b.net)}.`);
      if (s.direction === "i_paid_them" && b.net > 0) return fail(`You don't owe ${friend.name}: ${friend.name} owes you ${money(b.net)}.`);
      if (s.amount == null) items = settleAllItems(ctx.social, friend.id);
      else { const p = partialSettleItems(ctx.social, friend.id, s.amount); if (p.error) return fail(p.error); items = p.items; }
    }
    if (!items.length) return fail("Nothing to settle");
    const net = friendBalances(ctx.social).find((x) => x.id === friend.id)?.net ?? 0;
    const amt = s.amount ?? Math.abs(net);
    const lines = items.map((i) => ctx.social.splits.find((x) => x.id === i.splitId)!.merchant);
    return { choices: [{ label: `Settle ${money(amt)} with ${friend.name} · ${[...new Set(lines)].join(", ")}`, ops: [{ op: "settle", items: toOps(items) }], undo: [{ op: "settle", items: before(items) }] }] };
  }
  // name-only: everything open for that name, like the app's "Settled" button (no partial)
  const rows = ctx.txns.filter((t) => t.split?.some((x) => norm(x.name) === norm(s.friend) && !x.settled));
  if (!rows.length) return fail(`${s.friend} doesn't owe you anything.`);
  const owed = r2(rows.reduce((a, t) => a + t.split!.filter((x) => norm(x.name) === norm(s.friend) && !x.settled).reduce((b, x) => b + x.amount, 0), 0));
  if (s.amount != null && Math.abs(s.amount - owed) > 0.009) return fail(s.amount > owed ? `That's more than ${money(owed)}` : `${s.friend} owes ${money(owed)} in total; name-only friends settle in full.`);
  const name = rows[0].split!.find((x) => norm(x.name) === norm(s.friend))!.name;
  return { choices: [{ label: `${name} settled ${money(owed)} (${rows.length} bill${rows.length > 1 ? "s" : ""})`,
    ops: rows.map((t): Op => ({ op: "txn_update", row: fromTxn({ ...t, split: t.split!.map((x) => (x.name === name ? { ...x, settled: true } : x)) }) })),
    undo: rows.map((t): Op => ({ op: "txn_update", row: fromTxn(t) })) }] };
}

// ---------- mark a bill paid ----------
export function planMarkPaid(ctx: Ctx, intent: Intent): Result {
  const due = dueItems(ctx.recurring.filter((r) => r.type === "expense"), ctx.txns, ctx.now);
  const q = norm(intent.bill ?? intent.merchant ?? "");
  const hits = due.filter((r) => q && (norm(r.name).includes(q) || q.includes(norm(r.name))));
  if (!hits.length) return fail(q ? `No unpaid bill called ${intent.bill ?? intent.merchant} in Coming up.` : "Which bill? Say “paid rent”.");
  const amountOf = (r: Recurring) => intent.amount ?? r.amount;
  if (hits.some((r) => !(amountOf(r) > 0))) return fail("Enter an amount");
  return { choices: hits.slice(0, 5).map((r): Choice => {
    const amount = amountOf(r);
    const txn: Txn = { id: crypto.randomUUID(), date: paidAt(r.due, ctx.now), amount, type: r.type, category: r.category, merchant: r.name, mode: "AutoPay", recurringId: r.id };
    return { label: `Mark paid: ${r.name} ${money(amount)} (due ${dayLabel(r.due)})`, ops: [{ op: "txn_insert", row: fromTxn(txn) }], undo: [{ op: "txn_delete", id: txn.id }] };
  }) };
}

/** Intent → choices to confirm, or a message. */
export function plan(ctx: Ctx, intent: Intent): Result {
  switch (intent.action) {
    case "add": return planAdd(ctx, intent);
    case "edit": return planEdit(ctx, intent);
    case "delete": return planDelete(ctx, intent);
    case "settle": return planSettle(ctx, intent);
    case "mark_paid": return planMarkPaid(ctx, intent);
    case "undo": return ctx.lastUndo?.length ? { choices: [{ label: "Undo the last voice action", ops: ctx.lastUndo, undo: null }] } : fail("Nothing to undo.");
    default: return fail("I didn't get that. Try again, or add it in the app.");
  }
}

export const MAX_ACTIONS = 5;
/** Several actions from one sentence → one confirm line, saved together (all or nothing), one undo for all.
 *  Each part must resolve to exactly one choice; an edit/delete matching several entries has to be said on its own. */
export function planMany(ctx: Ctx, intents: Intent[]): Result {
  if (!intents.length) return fail("I didn't get that. Try again, or add it in the app.");
  if (intents.length === 1) return plan(ctx, intents[0]);
  if (intents.length > MAX_ACTIONS) return fail(`Up to ${MAX_ACTIONS} things at a time please.`);
  if (intents.some((i) => i.action === "undo")) return fail("Say “undo” on its own.");
  const ops: Op[] = [], undos: Op[][] = [], labels: string[] = [];
  let made = 0;
  for (const [k, intent] of intents.entries()) {
    const r = plan(ctx, intent);
    if ("error" in r) return fail(`${k + 1}: ${r.error}`);
    if (r.choices.length > 1) return fail(`${k + 1}: that matched more than one entry. Say it on its own.`);
    const c = r.choices[0];
    ops.push(...c.ops);
    labels.push(c.label);
    // a split created by this part: its undo points at that split by number ($new_split_1, _2 …), not "the latest"
    const creates = c.ops.some((o) => o.op === "save_split" && o.args.p_id === null);
    if (creates) made++;
    undos.push(creates ? JSON.parse(JSON.stringify(c.undo ?? []).replaceAll(`"${NEW_SPLIT}"`, `"${NEW_SPLIT}_${made}"`)) : c.undo ?? []);
  }
  return { choices: [{ label: `${intents.length} things: ${labels.join(" + ")}`, ops, undo: undos.reverse().flat() }] };
}
