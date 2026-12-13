/**
 * Security checks for trips (solo + shared), against the LOCAL database only. Run after
 * `npx supabase migration up --local`:  LOCAL_ANON_KEY=... npx tsx scripts/trips-rls.ts
 * Users alice/bob/carol@test.local (password testpass123). Alice and Bob are made friends; Carol is a stranger.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const KEY = process.env.LOCAL_ANON_KEY ?? "";
if (!KEY) throw new Error("Set LOCAL_ANON_KEY (local anon key only)");
let failed = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) failed++; console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(got)); };
async function login(email: string): Promise<[SupabaseClient, string]> {
  const c = createClient("http://127.0.0.1:54321", KEY, { auth: { persistSession: false } });
  let r = await c.auth.signInWithPassword({ email, password: "testpass123" });
  if (r.error) { await c.auth.signUp({ email, password: "testpass123" }); r = await c.auth.signInWithPassword({ email, password: "testpass123" }); }
  return [c, r.data.user!.id];
}

async function main() {
  const [alice, A] = await login("alice@test.local"), [bob, B] = await login("bob@test.local"), [carol, C] = await login("carol@test.local");
  // make Alice and Bob friends via an invite
  await alice.rpc("remove_friend", { p_friend: B });
  const { data: inv } = await alice.from("invites").insert({}).select("code").single();
  await bob.rpc("accept_invite", { p_code: inv!.code });
  const rows = (c: SupabaseClient, t: string, col: string, v: string) => c.from(t).select("*").eq(col, v).then((r) => r.data ?? []);
  const row = { date: new Date().toISOString(), amount: 500, type: "expense", category: "Food", merchant: "Test", mode: "UPI" };

  const trip = await alice.from("trips").insert({ name: "Goa" }).select("id").single();
  ok("create trip (creator can read it back at once)", !trip.error, trip.error);
  const tid = trip.data!.id as string;
  ok("creator is a member automatically", (await rows(alice, "trip_members", "trip_id", tid)).length === 1);
  ok("bob can't see it before being added", (await rows(bob, "trips", "id", tid)).length === 0);
  ok("bob can't link his expense to it yet", !!(await bob.from("transactions").insert({ ...row, trip_id: tid })).error);
  ok("alice can't add a stranger", !!(await alice.rpc("add_trip_member", { p_trip: tid, p_friend: C })).error);
  ok("carol can't add herself", !!(await carol.rpc("add_trip_member", { p_trip: tid, p_friend: C })).error);
  ok("alice adds bob", !(await alice.rpc("add_trip_member", { p_trip: tid, p_friend: B })).error);
  ok("bob sees the trip and both members", (await rows(bob, "trips", "id", tid)).length === 1 && (await rows(bob, "trip_members", "trip_id", tid)).length === 2);
  ok("bob reads alice's name", (await rows(bob, "people", "user_id", A)).length === 1);
  const bobTx = await bob.from("transactions").insert({ ...row, trip_id: tid }).select("id").single();
  ok("bob links his own expense to the shared trip", !bobTx.error, bobTx.error);
  ok("alice can't see bob's own trip expense", (await rows(alice, "transactions", "id", bobTx.data!.id)).length === 0);
  ok("bob can edit trip details", !(await bob.from("trips").update({ budget: 30000 }).eq("id", tid)).error
    && Number((await rows(alice, "trips", "id", tid))[0]?.budget) === 30000);
  await bob.from("trips").update({ user_id: B }).eq("id", tid);
  ok("bob can't take over the trip", (await rows(alice, "trips", "id", tid))[0]?.user_id === A);
  ok("carol sees nothing", (await rows(carol, "trips", "id", tid)).length === 0 && (await rows(carol, "trip_members", "trip_id", tid)).length === 0);

  const save = (c: SupabaseClient, shares: [string, number][], trip: string | null) => c.rpc("save_split", { p_id: null, p_payer: A, p_total: 2000,
    p_date: new Date().toISOString(), p_merchant: "Shack", p_category: "Food", p_shares: shares.map(([user_id, amount]) => ({ user_id, amount })), p_trip: trip });
  const sp = await save(alice, [[A, 1000], [B, 1000]], tid);
  ok("trip bill between members", !sp.error, sp.error);
  ok("trip bill can't include a non-member", !!(await save(alice, [[A, 1000], [C, 1000]], tid)).error);
  ok("bob sees the trip bill with its trip", (await rows(bob, "splits", "id", sp.data as string))[0]?.trip_id === tid);
  ok("carol can't see the trip bill", (await rows(carol, "splits", "id", sp.data as string)).length === 0);
  ok("old calls without p_trip still work", !(await alice.rpc("save_split", { p_id: null, p_payer: A, p_total: 100, p_date: new Date().toISOString(),
    p_merchant: "x", p_category: "Food", p_shares: [{ user_id: A, amount: 50 }, { user_id: B, amount: 50 }] })).error);

  ok("bob can't remove alice (creator)", !!(await bob.rpc("remove_trip_member", { p_trip: tid, p_user: A })).error);
  ok("bob can't delete the trip", ((await bob.from("trips").delete().eq("id", tid).select("id")).data ?? []).length === 0);
  ok("bob leaves", !(await bob.rpc("remove_trip_member", { p_trip: tid, p_user: B })).error);
  ok("bob's own expense is unlinked when he leaves", (await rows(bob, "transactions", "id", bobTx.data!.id))[0]?.trip_id === null);
  ok("bob still sees the bill he is in", (await rows(bob, "splits", "id", sp.data as string)).length === 1);
  ok("alice deletes the trip; the bill stays, unlinked", !(await alice.from("trips").delete().eq("id", tid)).error
    && (await rows(alice, "splits", "id", sp.data as string))[0]?.trip_id === null);

  for (const id of [sp.data as string]) await alice.rpc("delete_split", { p_id: id });
  await bob.from("transactions").delete().eq("id", bobTx.data!.id);
  console.log(failed ? `\n${failed} FAILED` : "\nall passed");
  process.exit(failed ? 1 : 0);
}
main();
