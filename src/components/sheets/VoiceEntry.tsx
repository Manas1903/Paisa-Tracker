"use client";

import { Copy, Mic } from "lucide-react";
import { useEffect, useState } from "react";
import posthog from "posthog-js";
import { createVoiceToken, revokeVoiceToken, voiceTokenStatus } from "@/lib/store";
import { field } from "@/components/sheets/Forms";

const URL_ = "https://paisa-tracker-app.vercel.app/api/voice";
const STEPS = [
  "Shortcuts app → ＋ → name it “Paisa Voice”.",
  "Add “Dictate Text” (Stop Listening: After Pause).",
  `Add “Get Contents of URL”: ${URL_} · Method POST · Request Body JSON · token = your token (Text) · text = Dictated Text.`,
  "Add “Get Dictionary Value”: key options, from Contents of URL.",
  "Add “Choose from List”: Dictionary Value (it shows the keys). Prompt: Save?",
  "Add “Get Dictionary Value”: value for Chosen Item, in the Dictionary Value from step 4.",
  "Add another “Get Contents of URL”: same URL · POST · JSON · token = your token · plan = that Dictionary Value (type Dictionary).",
  "Add “Get Dictionary Value”: key message → “Show Notification”: Dictionary Value.",
  "Settings → Accessibility → Touch → Back Tap → Double Tap → Paisa Voice. Or say “Hey Siri, Paisa Voice”.",
];

/** Settings → Voice entry: the personal token the iPhone Shortcut sends. Shown only with the `voice-entry` flag. */
export function VoiceEntry({ demo }: { demo?: boolean }) {
  const [on, setOn] = useState(() => posthog.isFeatureEnabled?.("voice-entry") === true);
  const [status, setStatus] = useState<Awaited<ReturnType<typeof voiceTokenStatus>> | undefined>(undefined);
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => posthog.onFeatureFlags?.(() => setOn(posthog.isFeatureEnabled("voice-entry") === true)), []);
  useEffect(() => { if (on && !demo) voiceTokenStatus().then(setStatus, () => setStatus(null)); }, [on, demo]);
  if (!on || demo) return null;

  const run = (f: () => Promise<void>) => f().catch((e) => setMsg(e instanceof Error ? e.message : String(e)));
  const make = () => run(async () => { setToken(await createVoiceToken()); setStatus(await voiceTokenStatus()); setMsg(""); });
  const revoke = () => run(async () => { await revokeVoiceToken(); setToken(""); setStatus(null); setMsg("Token revoked: the Shortcut stops working."); });
  const copy = () => navigator.clipboard.writeText(token).then(() => setMsg("Copied. Paste it into the Shortcut (both “token” fields)."), () => setMsg("Copy failed: select and copy it."));
  const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });

  return (
    <div className="space-y-2 rounded-2xl bg-soft p-3">
      <div className="flex items-center gap-2 text-sm font-bold"><Mic size={16} /> Voice entry (iPhone)</div>
      <p className="text-xs text-ink3">Double-tap the back of your iPhone and say an expense: add, change, delete, split, settle, mark a bill paid, undo. You always confirm first.</p>
      {status && !token && <p className="text-xs text-ink3">Token made {day(status.createdAt)}{status.lastUsedAt ? ` · last used ${day(status.lastUsedAt)}` : " · not used yet"}.</p>}
      {token && (
        <div className="space-y-1">
          <div className="flex gap-1.5">
            <input readOnly value={token} onFocus={(e) => e.target.select()} className={`${field} font-mono text-xs`} aria-label="Voice token" />
            <button type="button" onClick={copy} aria-label="Copy token" className="grid w-11 shrink-0 place-items-center rounded-2xl bg-ink text-card"><Copy size={16} /></button>
          </div>
          <p className="text-[11px] font-medium text-pop-pink">Shown only now. Anyone with it can add or change your expenses: keep it in the Shortcut only.</p>
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={make} className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-card">{status ? "New token" : "Create token"}</button>
        {status && <button type="button" onClick={revoke} className="rounded-full bg-card px-4 py-2 text-xs font-semibold text-pop-pink">Revoke</button>}
      </div>
      {msg && <p className="text-xs text-ink2">{msg}</p>}
      <details className="text-xs text-ink2">
        <summary className="cursor-pointer font-semibold">Set up the Shortcut (once per iPhone)</summary>
        <ol className="mt-1 list-decimal space-y-1 pl-4">{STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
      </details>
    </div>
  );
}
