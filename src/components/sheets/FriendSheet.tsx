"use client";

import { useState } from "react";
import { colorOf } from "@/lib/data";
import type { Social } from "@/lib/social";
import { fmtDate } from "@/lib/format";
import { friendBalances, friendSummary, friendTrail, money } from "@/lib/splits";
import { Chart, barsOption, donutOption, type ChartTheme } from "@/components/ui/charts";
import { Modal } from "./Forms";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const chip = "rounded-2xl bg-soft px-3 py-2";
const label = "mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wide text-ink3";

/** One friend: balance, the year together (month by month, by category, by place) and every bill between you. */
export function FriendSheet({ friend, social, T, onClose, onOpenSplit }: {
  friend: string | null; social: Social; T: ChartTheme; onClose: () => void; onOpenSplit: (splitId: string) => void;
}) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  if (!friend) return <Modal open={false} onClose={onClose} title="" onSubmit={onClose}>{null}</Modal>;

  const name = social.names[friend] ?? social.friends.find((f) => f.id === friend)?.name ?? "Friend";
  const bal = friendBalances(social).find((b) => b.id === friend);
  const net = bal?.net ?? 0;
  const all = friendSummary(social, friend, null), sum = friendSummary(social, friend, year);
  const pct = (n: number) => (all.together ? ` · ${Math.round((n / all.together) * 100)}%` : "");
  const lastMonth = year === now.getFullYear() ? now.getMonth() : 11;
  const months = sum.months.slice(0, lastMonth + 1);
  const trail = friendTrail(social, friend).filter((t) => t.split.date.getFullYear() === year).reverse();
  const byMonth = MONTHS.map((_, m) => trail.filter((t) => t.split.date.getMonth() === m)).map((lines, m) => ({ m, lines })).filter((g) => g.lines.length).reverse();
  const years = [...new Set(social.splits.filter((s) => s.shares.some((x) => x.userId === friend) && s.shares.some((x) => x.userId === social.me)).map((s) => s.date.getFullYear()))].sort();

  return (
    <Modal open onClose={onClose} title={name} onSubmit={onClose} submitLabel="Done">
      <div className="rounded-2xl bg-ink px-4 py-3 text-card">
        <p className="text-xs opacity-70">Right now</p>
        <p className="text-xl font-black tracking-tight">{net > 0 ? `${name} owes you ${money(net)}` : net < 0 ? `You owe ${name} ${money(-net)}` : "You're even"}</p>
      </div>

      <p className="mt-2 text-[11px] text-ink3">Only bills you split together. Neither of you sees the other&apos;s own spending here.</p>

      <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div className={`${chip} col-span-2`}><p className="text-[11px] text-ink3">Total spends together</p><p className="text-lg font-black tabular-nums">{money(all.together)} <span className="text-xs font-semibold text-ink3">· {all.bills} bill{all.bills === 1 ? "" : "s"}</span></p></div>
        <div className={chip}><p className="text-[11px] text-ink3">Your share</p><p className="font-bold tabular-nums">{money(all.mine)}<span className="text-xs font-semibold text-ink3">{pct(all.mine)}</span></p></div>
        <div className={chip}><p className="text-[11px] text-ink3">{name}&apos;s share</p><p className="font-bold tabular-nums">{money(all.theirs)}<span className="text-xs font-semibold text-ink3">{pct(all.theirs)}</span></p></div>
        <div className={`${chip} col-span-2`}><p className="text-[11px] text-ink3">Who paid the bill</p><p className="font-bold">You {all.iPaid} · {name} {all.theyPaid}{all.bills > all.iPaid + all.theyPaid ? ` · someone else ${all.bills - all.iPaid - all.theyPaid}` : ""}</p></div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-ink3">By year</span>
        {(years.length ? years : [year]).map((y) => (
          <button key={y} type="button" onClick={() => setYear(y)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${y === year ? "bg-ink text-card" : "bg-soft text-ink2"}`}>{y}</button>
        ))}
        {sum.bills > 0 && <span className="ml-auto text-xs text-ink3">{money(sum.together)} · {sum.bills} bill{sum.bills === 1 ? "" : "s"}</span>}
      </div>

      {!sum.bills ? <p className="mt-4 text-sm text-ink3">No bills together in {year} yet.</p> : <>
        <p className={label}>Month by month</p>
        <Chart height={200} option={barsOption(T, months.map((m) => MONTHS[m.month]), [
          { name: "Your share", data: months.map((m) => m.mine), color: T.slot[0] },
          { name: `${name}'s share`, data: months.map((m) => m.theirs), color: T.slot[1] },
        ])} />

        <p className={label}>Where it goes</p>
        <div className="flex items-center gap-3">
          <div className="w-28 shrink-0"><Chart height={112} option={donutOption(T, sum.categories.map((c) => ({ name: c.name, value: c.amount, color: colorOf(c.name, T.dark) })))} /></div>
          <ul className="min-w-0 flex-1 space-y-1 text-sm">
            {sum.categories.map((c) => (
              <li key={c.name} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorOf(c.name, T.dark) }} />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="text-xs text-ink3">{c.pct}%</span>
                <span className="w-20 text-right text-xs font-semibold tabular-nums">{money(c.amount)}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className={label}>Top places</p>
        <ul className="space-y-1 text-sm">
          {sum.places.map((p) => (
            <li key={p.name} className="flex justify-between gap-2"><span className="truncate">{p.name} <span className="text-[11px] text-ink3">· {p.count}×</span></span><span className="font-semibold tabular-nums">{money(p.amount)}</span></li>
          ))}
        </ul>
      </>}

      {byMonth.length > 0 && <>
        <p className={label}>Bills between you</p>
        <div className="space-y-2">
          {byMonth.map(({ m, lines }) => {
            const mo = sum.months[m];
            return (
              <div key={m} className="rounded-2xl bg-soft p-2">
                <div className="flex justify-between px-2 pb-1 text-xs font-semibold">
                  <span>{MONTHS[m]}</span>
                  <span className={mo.moved > 0 ? "text-pop-green" : mo.moved < 0 ? "text-pop-pink" : "text-ink3"}>{mo.moved ? `${mo.moved > 0 ? "+" : "−"}${money(Math.abs(mo.moved))}` : "even"}</span>
                </div>
                {lines.map(({ split: s, paidByMe, amount, open }) => (
                  <button key={s.id} type="button" onClick={() => onOpenSplit(s.id)} className={`flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm hover:bg-card ${open ? "" : "opacity-50"}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{s.merchant} <span className="text-[11px] text-ink3">· {fmtDate(s.date)}</span></span>
                      <span className="block text-[11px] text-ink3">{paidByMe ? "You" : name} paid {money(s.total)}{open && open !== amount ? ` · ${money(Math.abs(amount - open))} settled` : ""}</span>
                    </span>
                    <span className={`shrink-0 text-xs font-bold tabular-nums ${!open ? "" : amount > 0 ? "text-pop-green" : "text-pop-pink"}`}>
                      {open ? `${amount > 0 ? "+" : "−"}${money(Math.abs(open))}` : "settled"}
                    </span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </>}
    </Modal>
  );
}
