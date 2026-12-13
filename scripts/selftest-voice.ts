/** Voice entry planner: every expense action must come out exactly as the app would save it. Fake data only. */
import { plan, planMany, type Ctx, type Intent, type Op } from "../src/lib/voice";
import type { Txn } from "../src/lib/data";
import type { Social } from "../src/lib/social";

let failed = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) failed++; console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(got)); };

const now = new Date(2026, 11, 13, 18, 30);
const ago = (d: number, h = 12) => new Date(2026, 11, 13 - d, h);
const tx = (p: Partial<Txn> & { amount: number; merchant: string }): Txn => ({ id: crypto.randomUUID(), date: ago(1), type: "expense", category: "Food", mode: "UPI", ...p });
const social: Social = {
  me: "me", myName: "Manas", names: { me: "Manas", r: "Riya", a: "Aman" }, stats: {}, buddies: [], challenges: [], updatesSeenAt: now,
  friends: [{ id: "r", name: "Riya", iShare: false, theyShare: false, since: now }, { id: "a", name: "Aman", iShare: false, theyShare: false, since: now }],
  splits: [
    { id: "s1", payer: "me", total: 600, date: ago(10), merchant: "Movie", category: "Entertainment", shares: [{ userId: "me", amount: 300, settled: 0 }, { userId: "r", amount: 300, settled: 0 }] },
    { id: "s2", payer: "me", total: 400, date: ago(5), merchant: "Cab", category: "Transport", shares: [{ userId: "me", amount: 200, settled: 0 }, { userId: "r", amount: 200, settled: 0 }] },
  ],
};
const lunch = tx({ merchant: "Swiggy", amount: 480, date: ago(1) });
const kabirRow = tx({ merchant: "Groceries", amount: 800, split: [{ name: "Kabir", amount: 400, settled: false }], date: ago(3) });
const ctx = (over: Partial<Ctx> = {}): Ctx => ({
  me: "me", now, txns: [lunch, kabirRow, tx({ merchant: "Uber", amount: 150, date: ago(2), category: "Transport" })],
  recurring: [{ id: "rent", name: "Rent", kind: "Rent", type: "expense", category: "Rent", amount: 20000, day: 5, start: new Date(2026, 0, 5) }],
  cards: [{ name: "HDFC Swiggy" }, { name: "SBI Octane" }], custom: { expense: ["Gym"] },
  trips: [{ id: "goa", name: "Goa", members: ["me", "r"], createdBy: "me" }], social, lastUndo: null, ...over,
});
const go = (i: Partial<Intent>, c = ctx()) => plan(c, { action: "add", ...i } as Intent);
const ops = (r: ReturnType<typeof plan>) => ("choices" in r ? r.choices[0].ops : []);
const op = <K extends Op["op"]>(r: ReturnType<typeof plan>, k: K) => ops(r).find((o) => o.op === k) as (Op & { op: K }) | undefined;
const err = (r: ReturnType<typeof plan>) => ("error" in r ? r.error : "");

// ---------- add ----------
let r = go({ amount: 250, merchant: "Swiggy", category: "food", card: "hdfc swiggy" });
ok("add: card spend, category matched case-insensitively", op(r, "txn_insert")?.row.mode === "Card" && op(r, "txn_insert")?.row.account === "HDFC Swiggy" && op(r, "txn_insert")?.row.category === "Food", r);
ok("add: time of day = now on today", op(r, "txn_insert")?.row.date === now.toISOString(), op(r, "txn_insert")?.row.date);
r = go({ amount: 300, merchant: "Lunch" });
ok("add: mode defaults to UPI, category to Other", op(r, "txn_insert")?.row.mode === "UPI" && op(r, "txn_insert")?.row.category === "Other", r);
r = go({ amount: 300, category: "Bills" });
ok("add: no merchant → merchant = category", op(r, "txn_insert")?.row.merchant === "Bills", r);
ok("add: no amount → ask for it", /amount/.test(err(go({ merchant: "Lunch" }))));
r = go({ amount: 99, date: "2026-12-20" });
ok("add: future date allowed (app allows it)", op(r, "txn_insert")?.row.date.startsWith("2026-12-20") === true, r);
r = go({ amount: 500, category: "Pets" });
ok("add: new category → saved to my custom list + labelled", op(r, "profile")?.custom_options?.expense?.includes("Pets") === true && "choices" in r && /new category Pets/.test(r.choices[0].label), r);
r = go({ amount: 500, category: "gym" });
ok("add: my custom category is used, not duplicated", op(r, "txn_insert")?.row.category === "Gym" && !op(r, "profile"), r);
r = go({ amount: 500, card: "Axis Ace" });
ok("add: unknown card → new card on my profile", op(r, "profile")?.cards?.some((c) => c.name === "Axis Ace") === true && op(r, "txn_insert")?.row.account === "Axis Ace", r);
r = go({ amount: 500, tags: ["#Office", "office"] });
ok("add: tags cleaned like the app", JSON.stringify(op(r, "txn_insert")?.row.tags) === '["office"]', op(r, "txn_insert")?.row.tags);

// ---------- splits ----------
r = go({ amount: 1800, merchant: "Dinner", split: { people: [{ name: "Riya" }, { name: "aman" }] } });
let s = op(r, "save_split")?.args;
ok("split: linked equal 3 ways via save_split", s?.p_payer === "me" && s.p_shares.every((x) => x.amount === 600) && s.p_shares.length === 3, s);
ok("split: my payment method saved for the new split", op(r, "split_payment")?.split_id === "$new_split" && op(r, "split_payment")?.mode === "UPI", ops(r));
ok("split: undo deletes the new split", "choices" in r && JSON.stringify(r.choices[0].undo) === '[{"op":"delete_split","id":"$new_split"}]');
r = go({ amount: 100, split: { people: [{ name: "Riya" }, { name: "Aman" }] } });
s = op(r, "save_split")?.args;
ok("split: equal leftover paise go to the payer", s?.p_shares.find((x) => x.user_id === "me")?.amount === 33.34, s);
r = go({ amount: 900, merchant: "Cab", split: { people: [{ name: "Riya" }], payer: "Riya" } });
s = op(r, "save_split")?.args;
ok("split: friend paid, half each, no payment method for me", s?.p_payer === "r" && s.p_shares.every((x) => x.amount === 450) && !op(r, "split_payment"), ops(r));
r = go({ amount: 900, split: { people: [{ name: "Riya" }], payer: "Riya", plan: "full" } });
ok("split: 'Riya paid, I owe all'", op(r, "save_split")?.args.p_shares.find((x) => x.user_id === "me")?.amount === 900, ops(r));
r = go({ amount: 1200, merchant: "Groceries", split: { people: [{ name: "Kabir", amount: 400 }] } });
ok("split: name-only custom → my row holds my share", op(r, "txn_insert")?.row.amount === 800 && JSON.stringify(op(r, "txn_insert")?.row.split) === '[{"name":"Kabir","amount":400,"settled":false}]', ops(r));
ok("split: name-only friend can't be payer", /only you can be the payer/.test(err(go({ amount: 500, split: { people: [{ name: "Kabir" }], payer: "Kabir" } }))));
ok("split: linked + name-only can't mix", /not both/.test(err(go({ amount: 500, split: { people: [{ name: "Riya" }, { name: "Kabir" }] } }))));
r = go({ amount: 600, split: { people: [{ name: "Rohan" }] } });
ok("split: unknown name → new name-only friend, marked (new)", "choices" in r && /Rohan \(new\) owes/.test(r.choices[0].label) && op(r, "txn_insert")?.row.amount === 300, r);
ok("split: name-only with my share 0 refused", /more than ₹0/.test(err(go({ amount: 500, split: { people: [{ name: "Kabir", amount: 500 }] } }))));

// ---------- trips ----------
r = go({ amount: 1000, merchant: "Dinner", trip: "goa" });
s = op(r, "save_split")?.args;
ok("trip: naming a trip splits with everyone on it (app default)", s?.p_trip === "goa" && s.p_shares.length === 2, ops(r));
r = go({ amount: 200, merchant: "Coffee", trip: "Goa", justMine: true });
ok("trip: 'just mine' → my own row on the trip", op(r, "txn_insert")?.row.trip_id === "goa" && !op(r, "save_split"), ops(r));
ok("trip: unknown trip refused", /No trip/.test(err(go({ amount: 200, trip: "Ladakh" }))));

// ---------- delete / edit ----------
r = plan(ctx(), { action: "delete", target: { merchant: "swiggy", date: "2026-12-12" } });
ok("delete: finds yesterday's Swiggy, undo re-inserts it", op(r, "txn_delete")?.id === lunch.id && "choices" in r && r.choices[0].undo?.[0].op === "txn_insert", r);
r = plan(ctx(), { action: "delete", target: { merchant: "Cab" } });
ok("delete: shared split via delete_split, undo recreates it", op(r, "delete_split")?.id === "s2" && "choices" in r && r.choices[0].undo?.[0].op === "save_split", r);
ok("delete: nothing found → message", /couldn't find/.test(err(plan(ctx(), { action: "delete", target: { merchant: "Zomato" } }))));
r = plan(ctx(), { action: "edit", target: { merchant: "Swiggy" }, amount: 520 });
ok("edit: amount change keeps id/time, undo restores", op(r, "txn_update")?.row.amount === 520 && op(r, "txn_update")?.row.id === lunch.id && op(r, "txn_update")?.row.date === lunch.date.toISOString(), r);
r = plan(ctx(), { action: "edit", target: { merchant: "Swiggy" }, trip: "Goa" });
ok("edit: move to a trip", op(r, "txn_update")?.row.trip_id === "goa", r);
r = plan(ctx(), { action: "edit", target: { merchant: "Swiggy" }, split: { people: [{ name: "Riya" }] } });
ok("edit: plain → shared split (save_split, then delete my row)", op(r, "save_split")?.args.p_shares.length === 2 && op(r, "txn_delete")?.id === lunch.id, ops(r));
r = plan(ctx(), { action: "edit", target: { merchant: "Cab" }, split: { people: [{ name: "Riya" }, { name: "Aman" }] } });
ok("edit: can't add people to a shared split", /can't be added/.test(err(r)), r);
r = plan(ctx(), { action: "edit", target: { merchant: "Cab" }, amount: 600 });
ok("edit: shared total re-split with the same plan", op(r, "save_split")?.args.p_id === "s2" && op(r, "save_split")?.args.p_shares.every((x) => x.amount === 300) === true, ops(r));

// ---------- settle ----------
r = plan(ctx(), { action: "settle", settle: { friend: "Riya", amount: 400, direction: "they_paid_me" } });
const items = op(r, "settle")?.items;
ok("settle: linked partial, oldest first", items?.[0].split_id === "s1" && items[0].settled === 300 && items[1].split_id === "s2" && items[1].settled === 100, items);
ok("settle: more than owed refused", /more than/.test(err(plan(ctx(), { action: "settle", settle: { friend: "Riya", amount: 900 } }))));
ok("settle: wrong direction refused", /doesn't owe you|don't owe/.test(err(plan(ctx(), { action: "settle", settle: { friend: "Riya", direction: "i_paid_them" } }))));
r = plan(ctx(), { action: "settle", settle: { friend: "Kabir" } });
ok("settle: name-only settles all, like the app", JSON.stringify(op(r, "txn_update")?.row.split) === '[{"name":"Kabir","amount":400,"settled":true}]', r);
ok("settle: name-only partial refused", /settle in full/.test(err(plan(ctx(), { action: "settle", settle: { friend: "Kabir", amount: 100 } }))));

// ---------- mark paid / undo / misc ----------
r = plan(ctx(), { action: "mark_paid", bill: "rent" });
const paid = op(r, "txn_insert")?.row;
ok("mark paid: AutoPay, item amount, linked, dated due day 9am", paid?.mode === "AutoPay" && paid.amount === 20000 && paid.recurring_id === "rent" && new Date(paid.date).getHours() === 9, paid);
ok("undo: nothing to undo", /Nothing to undo/.test(err(plan(ctx(), { action: "undo" }))));
r = plan(ctx({ lastUndo: [{ op: "txn_delete", id: "x" }] }), { action: "undo" });
ok("undo: replays stored ops, no further undo", op(r, "txn_delete")?.id === "x" && "choices" in r && r.choices[0].undo === null, r);
// ---------- several actions in one sentence ----------
r = planMany(ctx(), [{ action: "add", amount: 200, merchant: "Swiggy" }, { action: "add", amount: 150, merchant: "Uber", category: "Transport", mode: "Cash" }]);
ok("many: two adds → one choice, both inserts, undo deletes both", "choices" in r && r.choices.length === 1 && ops(r).filter((o) => o.op === "txn_insert").length === 2 && r.choices[0].undo?.length === 2 && /2 things/.test(r.choices[0].label), r);
r = planMany(ctx(), [{ action: "add", amount: 300, merchant: "Dinner" }, { action: "settle", settle: { friend: "Kabir" } }, { action: "mark_paid", bill: "rent" }]);
ok("many: add + settle + mark paid together", ops(r).map((o) => o.op).join() === "txn_insert,txn_update,txn_insert", ops(r).map((o) => o.op));
r = planMany(ctx(), [{ action: "add", amount: 900, split: { people: [{ name: "Riya" }] } }, { action: "add", amount: 600, split: { people: [{ name: "Aman" }] } }]);
ok("many: two new splits → undo names each one", "choices" in r && JSON.stringify(r.choices[0].undo) === '[{"op":"delete_split","id":"$new_split_2"},{"op":"delete_split","id":"$new_split_1"}]', "choices" in r && r.choices[0].undo);
ok("many: one bad part stops all, says which", /^2: Say the amount/.test(err(planMany(ctx(), [{ action: "add", amount: 100 }, { action: "add", merchant: "Lunch" }]))));
ok("many: ambiguous edit must be said alone", /more than one entry/.test(err(planMany(ctx(), [{ action: "add", amount: 100 }, { action: "delete", target: { category: "Food" } }]))), err(planMany(ctx(), [{ action: "add", amount: 100 }, { action: "delete", target: { category: "Food" } }])));
ok("many: undo must be alone", /on its own/.test(err(planMany(ctx(), [{ action: "add", amount: 1 }, { action: "undo" }]))));
ok("many: more than 5 refused", /Up to 5/.test(err(planMany(ctx(), Array(6).fill({ action: "add", amount: 1 })))));

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
