import { createClient } from "@supabase/supabase-js";
import { env } from "./env";
import type { Book, CreditCard, CreditScore, Goal, Layout, Recurring, Trip, Txn } from "./data";
import { INSERT_BATCH, PAGE_SIZE } from "./config";
import { ymd } from "./dates";
import { TXN_COLS, fromTxn, toRec, toTrip, toTxn, type RecRow, type TripRow, type TxnRow } from "./rows";
export { fromTxn, toRec, toTrip, toTxn };

// The anon key is public by design: Row-Level Security limits every query to the signed-in user's rows.
export const supabase = createClient(env.supabaseUrl, env.supabaseAnonKey);

const fromRec = (r: Recurring) => ({
  name: r.name, kind: r.kind, type: r.type, category: r.category, amount: r.amount, day: r.day,
  month: r.month ?? null, start_date: ymd(r.start), tenure: r.tenure ?? null,
  annual_rate: r.annualRate ?? null, loan_principal: r.loanPrincipal ?? null,
  institution: r.institution ?? null, product: r.product ?? null, compounding_frequency: r.compoundingFrequency ?? null, payout_frequency: r.payoutFrequency ?? null,
  maturity_amount: r.maturityAmount ?? null, maturity_date: r.maturityDate ? ymd(r.maturityDate) : null, maturity_instruction: r.maturityInstruction ?? null,
  scheme_code: r.schemeCode ?? null, scheme_name: r.schemeName ?? null,
  units_held: r.unitsHeld ?? 0, held_invested: r.heldInvested ?? 0,
});

function check<T>(res: { data: T; error: { message: string } | null }) {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

/** Load everything for the signed-in user. Transactions are paged (API returns max 1000 rows per call). */
export async function loadBook(): Promise<Book> {
  const txns: Txn[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = check(await supabase.from("transactions").select(TXN_COLS).order("date").order("id").range(from, from + PAGE_SIZE - 1)) as TxnRow[];
    txns.push(...page.map(toTxn));
    if (page.length < PAGE_SIZE) break;
  }
  const [rec, goals, profile, trips] = await Promise.all([
    supabase.from("recurring").select("*"),
    supabase.from("goals").select("id,name,target,saved"),
    supabase.from("profiles").select("opening_balance,layout,cards,salary_cutoff,budgets,credit_scores,stock_quotes,monthly_salary,monthly_flexipay,custom_options").maybeSingle(),
    supabase.from("trips").select(TRIP_COLS).order("created_at", { ascending: false }),
  ]);
  return {
    txns,
    recurring: (check(rec) as RecRow[]).map(toRec),
    goals: (check(goals) as Goal[]).map((g) => ({ ...g, target: Number(g.target), saved: Number(g.saved) })),
    trips: (check(trips) as TripRow[]).map(toTrip),
    openingBalance: Number((check(profile) as { opening_balance: number } | null)?.opening_balance ?? 0),
    started: !!check(profile), // profile row exists once "Start fresh" or demo was chosen
    layout: (check(profile) as { layout: Layout | null } | null)?.layout ?? undefined,
    cards: (check(profile) as { cards: CreditCard[] } | null)?.cards ?? [],
    salaryCutoff: (check(profile) as { salary_cutoff: number | null } | null)?.salary_cutoff ?? null,
    salary: (() => { const p = check(profile) as { monthly_salary: number | null; monthly_flexipay: number | null } | null;
      return p?.monthly_salary != null || p?.monthly_flexipay != null ? { salary: Number(p.monthly_salary ?? 0), flexipay: Number(p.monthly_flexipay ?? 0) } : undefined; })(),
    budgets: (check(profile) as { budgets: Record<string, number> } | null)?.budgets ?? {},
    creditScores: (check(profile) as { credit_scores: CreditScore[] } | null)?.credit_scores ?? [],
    stockQuotes: (check(profile) as { stock_quotes: Book["stockQuotes"] } | null)?.stock_quotes ?? {},
    customOptions: (check(profile) as { custom_options: Book["customOptions"] } | null)?.custom_options ?? {},
  };
}

export async function addTxn(t: Txn): Promise<Txn> {
  return toTxn(check(await supabase.from("transactions").insert(fromTxn(t)).select(TXN_COLS).single()) as TxnRow);
}

/** Bulk insert (statement import), 500 rows per request. */
export async function addTxns(ts: Txn[]): Promise<Txn[]> {
  const out: Txn[] = [];
  for (let i = 0; i < ts.length; i += INSERT_BATCH) {
    out.push(...(check(await supabase.from("transactions").upsert(ts.slice(i, i + INSERT_BATCH).map(fromTxn), { onConflict: "id" }).select(TXN_COLS)) as TxnRow[]).map(toTxn));
  }
  return out;
}

export async function addRecurring(r: Recurring): Promise<Recurring> {
  return toRec(check(await supabase.from("recurring").insert(fromRec(r)).select("*").single()) as RecRow);
}

export async function addGoal(g: Goal): Promise<Goal> {
  const row = check(await supabase.from("goals").insert({ name: g.name, target: g.target, saved: g.saved }).select("id,name,target,saved").single()) as Goal;
  return { ...row, target: Number(row.target), saved: Number(row.saved) };
}

const goalRow = (g: Goal) => ({ ...g, target: Number(g.target), saved: Number(g.saved) });

export async function updateTxn(t: Txn): Promise<Txn> {
  return toTxn(check(await supabase.from("transactions").update(fromTxn(t)).eq("id", t.id).select(TXN_COLS).single()) as TxnRow);
}

/** Remove every row one statement import saved (RLS limits it to the signed-in user's rows). */
export async function deleteImport(importId: string) {
  check(await supabase.from("transactions").delete().eq("import_id", importId));
}

const TRIP_COLS = "id,name,destination,starts_on,ends_on,budget,user_id,trip_members(user_id)";
const fromTrip = (t: Trip) => ({ name: t.name.trim(), destination: t.destination?.trim() || null,
  starts_on: t.startsOn ? ymd(t.startsOn) : null, ends_on: t.endsOn ? ymd(t.endsOn) : null, budget: t.budget ?? null });

/** Create (no id) or update a trip. */
export async function saveTrip(t: Trip): Promise<Trip> {
  const q = t.id ? supabase.from("trips").update(fromTrip(t)).eq("id", t.id) : supabase.from("trips").insert(fromTrip(t));
  return toTrip(check(await q.select(TRIP_COLS).single()) as TripRow);
}
/** Any trip member adds one of their friends; leave = remove yourself; the creator can remove anyone else. */
export async function addTripMember(tripId: string, friendId: string) {
  check(await supabase.rpc("add_trip_member", { p_trip: tripId, p_friend: friendId }));
}
export async function removeTripMember(tripId: string, userId: string) {
  check(await supabase.rpc("remove_trip_member", { p_trip: tripId, p_user: userId }));
}

export async function deleteRow(table: "transactions" | "recurring" | "goals" | "trips", id: string) {
  check(await supabase.from(table).delete().eq("id", id));
}

/** Saves an edited recurring item. With `pastToo`, its linked past payments get the new name and amount as well;
 *  otherwise history is left exactly as it was (e.g. a price rise from now on). */
export async function updateRecurring(r: Recurring, pastToo: boolean): Promise<Recurring> {
  const row = toRec(check(await supabase.from("recurring").update(fromRec(r)).eq("id", r.id!).select("*").single()) as RecRow);
  if (pastToo) {
    check(await supabase.from("transactions")
      .update({ merchant: r.name, amount: r.amount, type: r.type, ...(r.kind === "SIP" ? { category: r.name } : { category: r.category }) })
      .eq("recurring_id", r.id!));
  }
  return row;
}

export async function updateGoal(g: Goal): Promise<Goal> {
  return goalRow(check(await supabase.from("goals").update({ name: g.name, target: g.target, saved: g.saved }).eq("id", g.id!).select("id,name,target,saved").single()) as Goal);
}

/** Cards list and salary cut-off (profile settings). */
export async function saveSettings(s: { cards?: CreditCard[]; salaryCutoff?: number | null; budgets?: Record<string, number>; creditScores?: CreditScore[]; stockQuotes?: Book["stockQuotes"]; salary?: Book["salary"]; customOptions?: Book["customOptions"] }) {
  const { data } = await supabase.auth.getSession();
  const row: Record<string, unknown> = {};
  if (s.cards) row.cards = s.cards;
  if (s.salaryCutoff !== undefined) row.salary_cutoff = s.salaryCutoff;
  if (s.salary) { row.monthly_salary = s.salary.salary; row.monthly_flexipay = s.salary.flexipay; }
  if (s.budgets) row.budgets = s.budgets;
  if (s.creditScores) row.credit_scores = s.creditScores;
  if (s.stockQuotes) row.stock_quotes = s.stockQuotes;
  if (s.customOptions) row.custom_options = s.customOptions;
  check(await supabase.from("profiles").update(row).eq("user_id", data.session!.user.id));
}

export async function saveLayout(layout: Layout) {
  const { data } = await supabase.auth.getSession();
  check(await supabase.from("profiles").update({ layout }).eq("user_id", data.session!.user.id));
}

export async function setOpeningBalance(n: number) {
  const { data } = await supabase.auth.getSession();
  check(await supabase.from("profiles").upsert({ user_id: data.session!.user.id, opening_balance: n }));
}

/** Copy a whole book (the demo) into the signed-in user's account. Starts by clearing it, so an
 *  interrupted import can simply be run again; the profile row is written last and marks it complete. */
export async function importBook(b: Book) {
  await clearBook();
  const recs = b.recurring.length ? (check(await supabase.from("recurring").insert(b.recurring.map(fromRec)).select("*")) as RecRow[]).map(toRec) : [];
  const tripIds = new Map<string, string>(); // demo trip id → new row id
  for (const tr of b.trips ?? []) tripIds.set(tr.id, (await saveTrip({ ...tr, id: "" })).id);
  const linked = b.txns.map((t) => ({ ...t, recurringId: recs.find((r) => r.name === t.merchant && r.type === t.type)?.id, tripId: t.tripId ? tripIds.get(t.tripId) : undefined }));
  for (let i = 0; i < linked.length; i += INSERT_BATCH) check(await supabase.from("transactions").insert(linked.slice(i, i + INSERT_BATCH).map(fromTxn)));
  if (b.goals.length) check(await supabase.from("goals").insert(b.goals.map((g) => ({ name: g.name, target: g.target, saved: g.saved }))));
  await setOpeningBalance(b.openingBalance);
  await saveSettings({ cards: b.cards ?? [], budgets: b.budgets ?? {}, creditScores: b.creditScores ?? [], salaryCutoff: b.salaryCutoff ?? null, stockQuotes: b.stockQuotes ?? {} });
}

/** Delete all of the signed-in user's data (RLS limits the deletes to their own rows). */
export async function clearBook() {
  for (const t of ["transactions", "recurring", "goals", "trips"]) check(await supabase.from(t).delete().not("id", "is", null));
  // what friends could still see: shared stats and goal-buddy progress (friendships and shared bills are theirs too, so they stay)
  for (const t of ["shared_stats", "goal_buddies"]) check(await supabase.from(t).delete().not("user_id", "is", null));
  check(await supabase.from("profiles").delete().not("user_id", "is", null));
}

// ---------- voice entry token (Settings → Voice entry; see app/api/voice) ----------
export async function voiceTokenStatus(): Promise<{ createdAt: Date; lastUsedAt?: Date } | null> {
  const r = check(await supabase.from("voice_tokens").select("created_at,last_used_at").maybeSingle()) as { created_at: string; last_used_at: string | null } | null;
  return r ? { createdAt: new Date(r.created_at), lastUsedAt: r.last_used_at ? new Date(r.last_used_at) : undefined } : null;
}
/** New token (replaces the old one). Shown once: only its hash is stored. */
export async function createVoiceToken(): Promise<string> {
  return check(await supabase.rpc("create_voice_token")) as string;
}
export async function revokeVoiceToken() {
  const { data } = await supabase.auth.getSession();
  check(await supabase.from("voice_tokens").delete().eq("user_id", data.session!.user.id));
}
