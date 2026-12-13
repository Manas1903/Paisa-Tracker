/**
 * Voice entry, AI step: spoken text → Intent (lib/voice.ts) with Gemini's free tier and a strict JSON schema.
 * Only the spoken text and the names it may pick from (categories, modes, cards, trips, friends, bills) are sent; never amounts or rows.
 */
import { MODES, pickList, type Ctx, type Intent } from "./voice";

const S = (description?: string) => ({ type: "STRING", nullable: true, ...(description ? { description } : {}) });
const N = (description?: string) => ({ type: "NUMBER", nullable: true, ...(description ? { description } : {}) });
const fields = {
  amount: N("rupees; 2k = 2000, 1.5 lakh = 150000; for a split: the full bill"),
  merchant: S("shop/what it was, short"),
  category: S("pick from the category list; a new name only if the user clearly asks for a new category"),
  mode: S("pick from the mode list (UPI, Cash, DebitCard, NetBanking, AutoPay, …); omit when a card is named"),
  card: S("credit card name from the card list, or the new card name the user says"),
  date: S("YYYY-MM-DD"),
  tags: { type: "ARRAY", nullable: true, items: { type: "STRING" } },
  trip: S("trip name from the list, or 'none' to remove it from a trip"),
  justMine: { type: "BOOLEAN", nullable: true, description: "user says only me / just mine / not split" },
  split: {
    type: "OBJECT", nullable: true, properties: {
      people: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, amount: N("this person's share if said") }, required: ["name"] } },
      payer: S("'me' or the friend who paid"),
      plan: { type: "STRING", nullable: true, enum: ["equal", "full", "custom"], description: "full = the other person owes all (2 people)" },
    }, required: ["people"],
  },
};
const ITEM = {
  type: "OBJECT",
  properties: {
    action: { type: "STRING", enum: ["add", "edit", "delete", "settle", "mark_paid", "undo", "unclear"] },
    ...fields,
    target: { type: "OBJECT", nullable: true, description: "which existing expense (edit/delete)", properties: {
      merchant: S(), amount: N(), date: S("YYYY-MM-DD"), category: S(), last: { type: "BOOLEAN", nullable: true, description: "the last one added" } } },
    settle: { type: "OBJECT", nullable: true, properties: {
      friend: { type: "STRING" }, amount: N(), direction: { type: "STRING", nullable: true, enum: ["they_paid_me", "i_paid_them"] }, split: S("a named bill, if said") }, required: ["friend"] },
    bill: S("bill name from the bills list (mark_paid)"),
  },
  required: ["action"],
};
export const SCHEMA = { type: "OBJECT", properties: { items: { type: "ARRAY", items: ITEM, description: "one item per action, in the order said" } }, required: ["items"] };

export function prompt(ctx: Ctx): string {
  const d = ctx.now, ymd = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  const names = [...new Set(ctx.txns.flatMap((t) => t.split?.map((s) => s.name) ?? []))];
  return [
    "You read one short spoken message from an Indian user of a personal expense app and fill the JSON schema. Expenses only. It may be in English, Hinglish or any Indian language, in any script (e.g. Devanagari); always answer with names from the lists below and English text for merchant.",
    `Today is ${d.toLocaleDateString("en-IN", { weekday: "long" })} ${ymd(d)} (India). "kal"/"yesterday"/"काल"/"कल" for a past spend = ${ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1))}. Omit date for today.`,
    "Actions: add = a new expense; edit = change an existing one (target = which one, other fields = only the new values said); delete; settle = a friend paid back or I paid a friend back;",
    "mark_paid = a bill from the bills list was paid (\"paid rent\"); undo; unclear = anything else (income, investments, questions).",
    "One message can hold several actions (\"Swiggy 200 and Uber 150 cash\"): put each in its own item, in order. Fields said once for all (date, card) apply to each.",
    "Split: list the other people (not me) in split.people; amounts only if said per person. \"Riya paid\" → payer Riya. \"half\"/\"equally\" → equal.",
    "Use names exactly as written in these lists when they match:",
    `categories: ${pickList(ctx, "expense").join(", ")}`,
    `modes: ${pickList(ctx, "mode").filter((m) => m !== "Card").join(", ") || MODES.join(", ")}`,
    `cards: ${ctx.cards.map((c) => c.name).join(", ") || "none"}`,
    `trips: ${ctx.trips.map((t) => t.name).join(", ") || "none"}`,
    `friends: ${[...ctx.social.friends.map((f) => f.name), ...names].join(", ") || "none"}`,
    `bills: ${ctx.recurring.filter((r) => r.type === "expense").map((r) => r.name).join(", ") || "none"}`,
    "Never invent an amount. If the amount is missing for add, leave it null.",
  ].join("\n");
}

export type AiResult = { intents?: Intent[]; error?: string; model: string; ms: number; status: number; inTokens?: number; outTokens?: number };

/** One Gemini call. Free tier only: the key's project must have no billing (then it can never charge). */
export async function understand(ctx: Ctx, text: string): Promise<AiResult> {
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const key = process.env.GEMINI_API_KEY;
  const t0 = Date.now();
  if (!key) return { error: "Voice isn't set up on the server (no Gemini key).", model, ms: 0, status: 0 };
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt(ctx) }] },
        contents: [{ role: "user", parts: [{ text: text.slice(0, 500) }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: SCHEMA },
      }),
    });
    const ms = Date.now() - t0;
    const body = await res.json().catch(() => ({}));
    const usage = { inTokens: body.usageMetadata?.promptTokenCount, outTokens: body.usageMetadata?.candidatesTokenCount };
    if (!res.ok) {
      const busy = res.status === 429 || res.status >= 500;
      return { error: busy ? "Voice is busy right now (free limit). Try again later or add it in the app." : `Voice AI error ${res.status}: ${body.error?.message ?? ""}`.trim(), model, ms, status: res.status, ...usage };
    }
    const raw = body.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
    const intents = ((JSON.parse(raw) as { items?: Intent[] }).items ?? []).filter((i) => i?.action);
    if (!intents.length) return { error: "I didn't get that. Try again.", model, ms, status: res.status, ...usage };
    return { intents, model, ms, status: res.status, ...usage };
  } catch (e) {
    return { error: e instanceof Error && e.name === "TimeoutError" ? "Voice took too long. Try again." : "I didn't get that. Try again.", model, ms: Date.now() - t0, status: 0 };
  }
}
