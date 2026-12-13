/**
 * Security checks for voice entry (voice_tokens, voice_read, voice_write), against the LOCAL database only. Run after
 * `npx supabase migration up --local`:  LOCAL_ANON_KEY=... npx tsx scripts/voice-rls.ts
 * Users alice/bob/carol@test.local (password testpass123). Alice and Bob are friends; Carol is a stranger.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const KEY = process.env.LOCAL_ANON_KEY ?? "";
if (!KEY) throw new Error("Set LOCAL_ANON_KEY (local anon key only)");
let failed = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) failed++; console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(got)); };
const client = () => createClient("http://127.0.0.1:54321", KEY, { auth: { persistSession: false } });
async function login(email: string): Promise<[SupabaseClient, string]> {
  const c = client();
  let r = await c.auth.signInWithPassword({ email, password: "testpass123" });
  if (r.error) { await c.auth.signUp({ email, password: "testpass123" }); r = await c.auth.signInWithPassword({ email, password: "testpass123" }); }
  return [c, r.data.user!.id];
}

async function main() {
  const [alice, A] = await login("alice@test.local"), [bob, B] = await login("bob@test.local"), [, C] = await login("carol@test.local");
  await alice.from("profiles").upsert({ user_id: A, opening_balance: 0 });
  await alice.rpc("remove_friend", { p_friend: B });
  const { data: inv } = await alice.from("invites").insert({}).select("code").single();
  await bob.rpc("accept_invite", { p_code: inv!.code });
  const anon = client(); // the voice server: anon key, no session

  ok("anon can't make a token", !!(await anon.rpc("create_voice_token")).error);
  const tok = (await alice.rpc("create_voice_token")).data as string;
  ok("alice gets a 64-char token", typeof tok === "string" && tok.length === 64, tok);
  ok("the token hash is not readable, even by its owner", !!(await alice.from("voice_tokens").select("token_hash")).error);
  ok("alice reads her own token row", ((await alice.from("voice_tokens").select("user_id,last_used_at")).data ?? []).length === 1);
  ok("bob can't see alice's token row", ((await bob.from("voice_tokens").select("user_id").eq("user_id", A)).data ?? []).length === 0);
  ok("voice_become is not callable from outside", !!(await anon.rpc("voice_become", { p_token: tok, p_count: false })).error);

  ok("bad token is refused", /bad token/.test((await anon.rpc("voice_read", { p_token: "nope" })).error?.message ?? ""));
  const read = await anon.rpc("voice_read", { p_token: tok });
  ok("voice_read works with the token", !read.error && read.data.user_id === A, read.error);
  ok("voice_read lists bob as a friend", (read.data.friends as string[]).includes(B), read.data.friends);

  const id = crypto.randomUUID();
  const row = { id, date: new Date().toISOString(), amount: 250, type: "expense", category: "Food", merchant: "Swiggy", mode: "UPI", tags: [] };
  let w = await anon.rpc("voice_write", { p_token: tok, p_ops: [{ op: "txn_insert", row }], p_undo: [{ op: "txn_delete", id }] });
  ok("voice_write inserts alice's expense", !w.error, w.error);
  const mine = (await alice.from("transactions").select("id,amount").eq("id", id)).data ?? [];
  ok("alice sees it in the app", mine.length === 1 && Number(mine[0].amount) === 250, mine);
  w = await anon.rpc("voice_write", { p_token: tok, p_ops: [{ op: "txn_insert", row }], p_undo: null });
  ok("retried insert doesn't duplicate", !w.error && ((await alice.from("transactions").select("id").eq("id", id)).data ?? []).length === 1);
  ok("undo replaced by the latest write", JSON.stringify((await anon.rpc("voice_read", { p_token: tok })).data.last_undo) === "null");

  const bobRow = (await bob.from("transactions").insert({ date: new Date().toISOString(), amount: 99, type: "expense", category: "Food", merchant: "Bob's", mode: "UPI" }).select("id").single()).data!;
  w = await anon.rpc("voice_write", { p_token: tok, p_ops: [{ op: "txn_update", row: { ...row, id: bobRow.id, amount: 1 } }], p_undo: null });
  ok("alice's token can't edit bob's row", !!w.error);
  await anon.rpc("voice_write", { p_token: tok, p_ops: [{ op: "txn_delete", id: bobRow.id }], p_undo: null });
  ok("alice's token can't delete bob's row", ((await bob.from("transactions").select("id").eq("id", bobRow.id)).data ?? []).length === 1);

  // shared split through the app's own save_split, acting as alice
  w = await anon.rpc("voice_write", { p_token: tok, p_ops: [{ op: "save_split", args: { p_id: null, p_payer: A, p_total: 900, p_date: new Date().toISOString(), p_merchant: "Dinner", p_category: "Food",
    p_shares: [{ user_id: A, amount: 450 }, { user_id: B, amount: 450 }], p_trip: null } }], p_undo: null });
  ok("voice split with a friend goes through save_split", !w.error, w.error);
  ok("bob sees the split", ((await bob.from("splits").select("id").eq("merchant", "Dinner")).data ?? []).length >= 1);
  w = await anon.rpc("voice_write", { p_token: tok, p_ops: [{ op: "save_split", args: { p_id: null, p_payer: A, p_total: 100, p_date: new Date().toISOString(), p_merchant: "X", p_category: "Food",
    p_shares: [{ user_id: A, amount: 50 }, { user_id: C, amount: 50 }], p_trip: null } }], p_undo: null });
  ok("voice can't split with a stranger (app rule)", !!w.error);
  const sp = (merchant: string) => ({ op: "save_split", args: { p_id: null, p_payer: A, p_total: 200, p_date: new Date().toISOString(), p_merchant: merchant, p_category: "Food", p_shares: [{ user_id: A, amount: 100 }, { user_id: B, amount: 100 }], p_trip: null } });
  w = await anon.rpc("voice_write", { p_token: tok, p_ops: [sp("Batch1"), sp("Batch2")], p_undo: [{ op: "delete_split", id: "$new_split_2" }, { op: "delete_split", id: "$new_split_1" }] });
  const undo = (await anon.rpc("voice_read", { p_token: tok })).data.last_undo as { id: string }[];
  const ids = ((await alice.from("splits").select("id,merchant").in("merchant", ["Batch1", "Batch2"])).data ?? []) as { id: string; merchant: string }[];
  ok("batch: undo names both new splits in reverse order", !w.error && undo?.[0].id === ids.find((x) => x.merchant === "Batch2")?.id && undo?.[1].id === ids.find((x) => x.merchant === "Batch1")?.id, { err: w.error, undo, ids });
  w = await anon.rpc("voice_write", { p_token: tok, p_ops: undo, p_undo: null });
  ok("batch: undo removes both", !w.error && ((await alice.from("splits").select("id").in("merchant", ["Batch1", "Batch2"])).data ?? []).length === 0, w.error);
  w = await anon.rpc("voice_write", { p_token: tok, p_ops: [{ op: "profile", custom_options: { expense: ["Gym"] } }], p_undo: null });
  ok("profile custom options saved", !w.error && JSON.stringify((await alice.from("profiles").select("custom_options").single()).data?.custom_options) === '{"expense":["Gym"]}');
  w = await anon.rpc("voice_write", { p_token: tok, p_ops: [{ op: "drop_table" }], p_undo: null });
  ok("unknown op refused", !!w.error);

  // daily cap: 50 reads per IST day
  let capped = false;
  for (let k = 0; k < 52 && !capped; k++) capped = /daily limit/.test((await anon.rpc("voice_read", { p_token: tok })).error?.message ?? "");
  ok("51st read in a day is refused", capped);

  const old = tok, fresh = (await alice.rpc("create_voice_token")).data as string;
  ok("regenerating kills the old token", !!(await anon.rpc("voice_read", { p_token: old })).error && !(await anon.rpc("voice_read", { p_token: fresh })).error);
  await alice.from("voice_tokens").delete().eq("user_id", A);
  ok("revoke (delete) kills the token", !!(await anon.rpc("voice_read", { p_token: fresh })).error);

  await alice.from("transactions").delete().eq("id", id);
  await bob.from("transactions").delete().eq("id", bobRow.id);
  console.log(failed ? `\n${failed} FAILED` : "\nall passed");
  process.exit(failed ? 1 : 0);
}
main();
