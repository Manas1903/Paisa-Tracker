"use client";

import { useState } from "react";
import { colorOf, expenseAmount, type Trip, type Txn } from "@/lib/data";
import { fmt, fmtDate } from "@/lib/format";
import type { Social } from "@/lib/social";
import { friendName, tripBalances } from "@/lib/splits";
import { ymd, DAY } from "@/lib/dates";
import { Modal, field } from "./Forms";

/** Spend on one trip: total, budget, per day, by category, and its bills. Pure, tested in selftest. */
export function tripSummary(trip: Trip, txns: Txn[]) {
  const bills = txns.filter((t) => t.tripId === trip.id && t.type === "expense").sort((a, b) => a.date.getTime() - b.date.getTime());
  const total = bills.reduce((a, t) => a + expenseAmount(t), 0);
  const cats = new Map<string, number>();
  for (const t of bills) cats.set(t.category, (cats.get(t.category) ?? 0) + expenseAmount(t));
  const days = trip.startsOn && trip.endsOn ? Math.round((trip.endsOn.getTime() - trip.startsOn.getTime()) / DAY) + 1 : null;
  return { bills, total, perDay: days ? total / days : null, days, left: trip.budget ? trip.budget - total : null,
    categories: [...cats].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount) };
}

/** New trip (trip = null + editing), edit, or view one trip. */
export function TripSheet({ open, trip, txns, dark, social, onClose, onSave, onDelete, onOpenTxn, onAddMember, onRemoveMember }: {
  open: boolean; trip: Trip | null; txns: Txn[]; dark: boolean; social?: Social | null; onClose: () => void;
  onSave: (t: Trip) => Promise<void>; onDelete?: (t: Trip) => Promise<void>; onOpenTxn: (t: Txn) => void;
  onAddMember?: (t: Trip, friendId: string) => Promise<void>; onRemoveMember?: (t: Trip, userId: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(!trip);
  const [name, setName] = useState(trip?.name ?? "");
  const [destination, setDestination] = useState(trip?.destination ?? "");
  const [startsOn, setStartsOn] = useState(trip?.startsOn ? ymd(trip.startsOn) : "");
  const [endsOn, setEndsOn] = useState(trip?.endsOn ? ymd(trip.endsOn) : "");
  const [budget, setBudget] = useState(trip?.budget ? String(trip.budget) : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (!name.trim()) return setErr("Give the trip a name");
    if (startsOn && endsOn && endsOn < startsOn) return setErr("The trip ends before it starts");
    setBusy(true); setErr("");
    try {
      await onSave({ id: trip?.id ?? "", name: name.trim(), destination: destination.trim() || undefined,
        startsOn: startsOn ? new Date(`${startsOn}T00:00`) : undefined, endsOn: endsOn ? new Date(`${endsOn}T00:00`) : undefined, budget: Number(budget) || undefined });
      if (trip) setEditing(false); else onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  if (editing) return (
    <Modal open={open} onClose={onClose} title={trip ? "Edit trip" : "New trip"} onSubmit={save} busy={busy} submitLabel={trip ? "Save" : "Create trip"}
      onDelete={trip && onDelete && (!social || !trip.createdBy || trip.createdBy === social.me) ? () => onDelete(trip) : undefined}>
      <div className="space-y-2">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Trip name, e.g. Goa" className={field} />
        <input value={destination} onChange={(e) => setDestination(e.target.value)} maxLength={80} placeholder="Where (optional)" className={field} />
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1"><span className="text-xs font-medium text-ink3">From (optional)</span><input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={field} /></label>
          <label className="space-y-1"><span className="text-xs font-medium text-ink3">To (optional)</span><input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={field} /></label>
        </div>
        <input inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d]/g, ""))} placeholder="Budget ₹ per person (optional)" className={field} />
        {trip && <p className="text-xs text-ink3">Deleting a trip keeps its expenses; they just stop being part of a trip.</p>}
        {err && <p className="text-sm font-medium text-pop-pink">{err}</p>}
      </div>
    </Modal>
  );

  const t = trip!, sum = tripSummary(t, txns);
  const me = social?.me, members = t.members ?? [], shared = members.length > 1;
  const group = social ? tripBalances(social, t.id) : null;
  // The budget is per person: compared with your own spend (your bills + your share of shared ones).
  const used = t.budget ? Math.min(1, sum.total / t.budget) : 0;
  const left = t.budget ? t.budget - sum.total : 0;
  const nameOf = (id: string) => (id === me ? "You" : social ? friendName(social, id) : "Friend");
  const canAdd = (social?.friends ?? []).filter((f) => !members.includes(f.id));
  const act = async (f: () => Promise<void>) => { setBusy(true); setErr(""); try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal open={open} onClose={onClose} title={`✈️ ${t.name}`} onSubmit={onClose} submitLabel="Done">
      <p className="-mt-2 text-sm text-ink3">{[t.destination, t.startsOn && `${fmtDate(t.startsOn)}${t.endsOn ? ` – ${fmtDate(t.endsOn)}` : ""}`].filter(Boolean).join(" · ") || "No destination or dates"}
        {" · "}<button type="button" onClick={() => setEditing(true)} className="font-semibold text-ink underline">Edit</button></p>

      <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div className="col-span-2 rounded-2xl bg-ink px-4 py-3 text-card">
          <p className="text-xs opacity-70">{shared ? "Your spend on this trip" : "Spent on this trip"}</p>
          <p className="text-2xl font-black tracking-tight tabular-nums">{fmt(sum.total)}</p>
          {shared && group && <p className="text-xs opacity-80">Everyone together on shared bills: {fmt(group.total)}</p>}
          {t.budget && <>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/20"><div className={`h-full rounded-full ${left < 0 ? "bg-pop-pink" : "bg-pop-lime"}`} style={{ width: `${used * 100}%` }} /></div>
            <p className="mt-1 text-xs opacity-80">{left >= 0 ? `${fmt(left)} left of ${shared ? "your " : ""}${fmt(t.budget)}` : `${fmt(-left)} over ${shared ? "your " : "the "}${fmt(t.budget)} budget`}</p>
          </>}
        </div>
        <div className="rounded-2xl bg-soft px-3 py-2"><p className="text-[11px] text-ink3">Bills</p><p className="font-bold">{sum.bills.length}</p></div>
        <div className="rounded-2xl bg-soft px-3 py-2"><p className="text-[11px] text-ink3">Per day</p><p className="font-bold tabular-nums">{sum.perDay ? fmt(sum.perDay) : "add dates"}</p></div>
      </div>

      {social && <>
        <p className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wide text-ink3">Who&apos;s going</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {members.map((id) => (
            <span key={id} className="flex items-center gap-1 rounded-full bg-soft py-1 pl-3 pr-2 text-xs font-semibold">
              {nameOf(id)}
              {onRemoveMember && id !== t.createdBy && (id === me || me === t.createdBy) && (
                <button type="button" disabled={busy} onClick={() => act(() => onRemoveMember(t, id))} aria-label={id === me ? "Leave trip" : `Remove ${nameOf(id)}`}
                  className="rounded-full px-1 text-ink3 hover:text-pop-pink">{id === me ? "leave" : "×"}</button>
              )}
            </span>
          ))}
          {onAddMember && canAdd.length > 0 && (
            <select value="" disabled={busy} onChange={(e) => e.target.value && act(() => onAddMember(t, e.target.value))} aria-label="Add a friend to this trip"
              className="rounded-full border border-dashed border-line bg-card px-3 py-1 text-xs font-semibold text-ink2">
              <option value="">＋ Add friend</option>
              {canAdd.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          )}
        </div>
        {shared && <p className="mt-1 text-[11px] text-ink3">Pick this trip when adding an expense: it splits equally with everyone here by default. Your own non-split trip expenses stay private.</p>}
      </>}

      {shared && group && group.people.length > 0 && <>
        <p className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wide text-ink3">Shared bills · who owes whom</p>
        <ul className="space-y-1 text-sm">
          {group.people.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 rounded-xl bg-soft px-3 py-1.5">
              <span className="font-semibold">{p.name}</span>
              <span className="text-xs text-ink3">paid {fmt(p.paid)} · share {fmt(p.share)}</span>
              <span className={`text-xs font-bold tabular-nums ${p.open > 0 ? "text-pop-green" : p.open < 0 ? "text-pop-pink" : "text-ink3"}`}>
                {p.open > 0 ? `gets ${fmt(p.open)}` : p.open < 0 ? `owes ${fmt(-p.open)}` : "even"}
              </span>
            </li>
          ))}
        </ul>
      </>}

      {sum.categories.length > 0 && <>
        <p className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wide text-ink3">Where it went</p>
        <ul className="space-y-1.5 text-sm">
          {sum.categories.map((c) => (
            <li key={c.name}>
              <div className="flex justify-between"><span>{c.name}</span><span className="font-semibold tabular-nums">{fmt(c.amount)} <span className="text-xs font-normal text-ink3">{Math.round((c.amount / sum.total) * 100)}%</span></span></div>
              <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-soft"><div className="h-full rounded-full" style={{ width: `${(c.amount / sum.total) * 100}%`, background: colorOf(c.name, dark) }} /></div>
            </li>
          ))}
        </ul>
      </>}

      <p className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wide text-ink3">Bills</p>
      {!sum.bills.length ? <p className="text-sm text-ink3">No expenses yet. Pick this trip when you add an expense.</p> : (
        <ul className="divide-y divide-line">
          {sum.bills.map((b) => (
            <li key={b.id}>
              <button type="button" onClick={() => onOpenTxn(b)} className="flex w-full items-center gap-2 py-2 text-left text-sm">
                <span className="min-w-0 flex-1 truncate">{b.merchant} <span className="text-[11px] text-ink3">· {fmtDate(b.date)} · {b.category}</span></span>
                <span className="font-semibold tabular-nums">{fmt(expenseAmount(b))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
