// Voice entry for the iPhone Shortcut (Back Tap / Siri). Two calls, both POST JSON:
//   { token, text }  → { ok, title, options: { "<label>": plan } }   (preview: nothing is saved)
//   { token, plan }  → { ok, message }                               (save the option the user picked)
// The token is the user's personal voice token (Settings). Writes go through voice_write (docs/adr/0002-voice-acts-as-user.md).
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { toRec, toTrip, toTxn, type RecRow, type TripRow, type TxnRow } from "@/lib/rows";
import { planMany, type Ctx, type Op } from "@/lib/voice";
import { understand } from "@/lib/voiceAi";
import type { Social } from "@/lib/social";

process.env.TZ = "Asia/Kolkata"; // dates in the app are Indian local dates; the server runs in UTC otherwise
export const maxDuration = 30;

const db = () => createClient(env.supabaseUrl, env.supabaseAnonKey, { auth: { persistSession: false } });
const OPS = new Set(["txn_insert", "txn_update", "txn_delete", "save_split", "split_payment", "delete_split", "settle", "profile"]);
// choices = the labels, in order (Shortcuts' "Choose from List" shows a list's items; on a dictionary it shows the values)
const reply = (ok: boolean, title: string, options?: Record<string, unknown>) =>
  Response.json(options ? { ok, title, choices: Object.keys(options), options } : { ok, title, message: title }, { headers: { "Cache-Control": "no-store" } });
// The Shortcut always shows a pick list; an error becomes one option that saves nothing.
const problem = (msg: string) => reply(false, msg, { [`❌ ${msg}`]: { ops: [], undo: null } });

function dbError(message: string) {
  if (/bad token/.test(message)) return "Voice token isn't valid. Make a new one in the app: Settings → Voice entry.";
  if (/daily limit/.test(message)) return "Daily voice limit reached (50). Try again tomorrow.";
  return message.replace(/^voice: /, "");
}

type Read = {
  user_id: string; txns: (TxnRow & { created_at: string })[]; recurring: RecRow[]; profile: { cards: Ctx["cards"] | null; custom_options: Ctx["custom"] | null } | null;
  trips: TripRow[]; friends: string[]; people: Record<string, string>; last_undo: Op[] | null;
  splits: { id: string; payer: string; total: number; date: string; merchant: string; category: string; trip_id: string | null; split_shares: { user_id: string; amount: number; settled: number }[]; mine: { mode: string; account: string | null } | null }[];
};
function toCtx(r: Read): Ctx {
  const social: Social = {
    me: r.user_id, myName: r.people[r.user_id] ?? null, names: r.people, stats: {}, buddies: [], challenges: [], updatesSeenAt: new Date(),
    friends: r.friends.map((id) => ({ id, name: r.people[id] ?? "Friend", iShare: false, theyShare: false, since: new Date() })),
    splits: r.splits.map((s) => ({ id: s.id, payer: s.payer, total: Number(s.total), date: new Date(s.date), merchant: s.merchant, category: s.category, tripId: s.trip_id ?? undefined,
      shares: s.split_shares.map((x) => ({ userId: x.user_id, amount: Number(x.amount), settled: Number(x.settled) })), mine: s.mine ? { mode: s.mine.mode, account: s.mine.account ?? undefined } : undefined })),
  };
  return {
    me: r.user_id, now: new Date(), social, lastUndo: r.last_undo,
    txns: r.txns.map((t) => Object.assign(toTxn(t), { createdAt: new Date(t.created_at) })),
    recurring: r.recurring.map(toRec), trips: r.trips.map(toTrip),
    cards: r.profile?.cards ?? [], custom: r.profile?.custom_options ?? {},
  };
}

/** Server-side PostHog event, sent after the reply. Never the spoken text, amounts or names. */
function track(distinctId: string, event: string, properties: Record<string, unknown>) {
  console.log(JSON.stringify({ voice: event, ...properties })); // Vercel runtime log: stage/outcome only, never text, amounts or ids
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return;
  after(() => fetch("https://eu.i.posthog.com/i/v0/e/", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key, event, distinct_id: distinctId, properties: { ...properties, $process_person_profile: false } }),
  }).catch(() => {}));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as { token?: unknown; text?: unknown; plan?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (!token) return problem("Missing voice token. Copy it from the app: Settings → Voice entry.");
  const supabase = db();

  // ----- save the picked option -----
  if (body && "plan" in body) {
    // the Shortcut may send the picked option as a dictionary or as its JSON text
    let p = body.plan as { ops?: unknown; undo?: unknown } | string | null;
    if (typeof p === "string") { try { p = JSON.parse(p); } catch { p = null; } }
    if (typeof p !== "object") p = null;
    const ops = Array.isArray(p?.ops) ? (p!.ops as Op[]) : [];
    if (!ops.length) return reply(true, "Nothing changed.");
    if (ops.length > 30 || ops.some((o) => !o || !OPS.has(o.op))) return reply(false, "That action isn't allowed.");
    const undo = Array.isArray(p?.undo) && (p!.undo as Op[]).every((o) => o && OPS.has(o.op)) ? p!.undo : null;
    const { data: uid, error } = await supabase.rpc("voice_write", { p_token: token, p_ops: ops, p_undo: undo });
    if (uid) track(uid as string, error ? "voice_failed" : "voice_saved", { ops: ops.map((o) => o.op), stage: "save", reason: error ? dbError(error.message).slice(0, 80) : undefined });
    return error ? reply(false, `Not saved: ${dbError(error.message)}`) : reply(true, "Saved ✓");
  }

  // ----- preview -----
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return problem("I didn't hear anything. Try again.");
  const read = await supabase.rpc("voice_read", { p_token: token });
  if (read.error) return problem(dbError(read.error.message));
  const ctx = toCtx(read.data as Read);
  const ai = await understand(ctx, text);
  track(ctx.me, "$ai_generation", { $ai_provider: "google", $ai_model: ai.model, $ai_latency: ai.ms / 1000, $ai_http_status: ai.status,
    $ai_input_tokens: ai.inTokens, $ai_output_tokens: ai.outTokens, $ai_is_error: !!ai.error, feature: "voice" });
  if (!ai.intents) { track(ctx.me, "voice_failed", { stage: "ai", reason: ai.error?.slice(0, 80) }); return problem(ai.error!); }
  const actions = ai.intents.map((i) => i.action).join(",");
  const result = planMany(ctx, ai.intents);
  if ("error" in result) { track(ctx.me, "voice_failed", { stage: "plan", action: actions, reason: result.error.slice(0, 80) }); return problem(result.error); }
  track(ctx.me, "voice_preview", { action: actions, parts: ai.intents.length, choices: result.choices.length, ms: ai.ms });
  const options: Record<string, { ops: Op[]; undo: Op[] | null }> = {};
  for (const c of result.choices) options[(result.choices.length > 1 ? "" : "✅ ") + c.label.slice(0, 400)] = { ops: c.ops, undo: c.undo };
  return reply(true, result.choices.length > 1 ? "Which one?" : "Save this?", options);
}
