/** Coming-up bills: which cycle is unpaid, and when "Mark paid" dates the payment. Shared by the app and voice entry. */
import { nextDue, paysFor, type Recurring, type Txn } from "./data";
import { PAID_WINDOW_DAYS } from "./config";
import { DAY } from "./dates";

export type DueItem = Recurring & { due: Date; overdue: boolean };

/** A cycle counts as paid when a transaction with the item's name and type falls within 14 days of its due date,
 *  so paying a few days early or late still ticks off the right month. */
const isPaid = (r: Recurring, due: Date, txns: Txn[]) =>
  txns.some((t) => paysFor(t, r) && Math.abs(t.date.getTime() - due.getTime()) <= PAID_WINDOW_DAYS * DAY);

/** When a payment is recorded: the due date (9 am) if it's already past, otherwise now. Never in the future. */
export const paidAt = (due: Date, now: Date) => {
  const at = new Date(due.getFullYear(), due.getMonth(), due.getDate(), 9);
  return at < now ? at : now;
};

/** Earliest unpaid cycle of each item from this month on: overdue ones plus anything due in the next 30 days. */
export function dueItems(recurring: Recurring[], txns: Txn[], now: Date): DueItem[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out: DueItem[] = [];
  for (const r of recurring) {
    let from = new Date(now.getFullYear(), now.getMonth(), 1);
    for (let k = 0; k < 14; k++) {
      const d = nextDue(r, from);
      if (!d) break;
      if (!isPaid(r, d, txns)) {
        if (d < today || d.getTime() - today.getTime() <= 30 * DAY) out.push({ ...r, due: d, overdue: d < today });
        break;
      }
      from = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    }
  }
  return out.sort((a, b) => a.due.getTime() - b.due.getTime());
}

