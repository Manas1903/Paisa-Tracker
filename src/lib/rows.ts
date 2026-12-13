/** Row shapes as stored in Supabase and the mappers to/from the app types (no network; shared by store.ts and voice entry). */
import type { Recurring, RecurringKind, SplitShare, Trip, Txn, TxnType } from "./data";
import { ymd } from "./dates";

export type TxnRow = {
  id: string; date: string; amount: number; type: TxnType; category: string; merchant: string; mode: string; is_refund: boolean | null;
  recurring_id: string | null; account: string | null; split: SplitShare[] | null; annual_rate: number | string | null; tenure_months: number | null;
  institution: string | null; product: string | null; compounding_frequency: Txn["compoundingFrequency"] | null; payout_frequency: Txn["payoutFrequency"] | null;
  maturity_amount: number | string | null; maturity_date: string | null; maturity_instruction: Txn["maturityInstruction"] | null;
  stock_symbol: string | null; stock_quantity: number | string | null; stock_unit_price: number | string | null;
  import_id: string | null; import_label: string | null; tags: string[] | null; trip_id: string | null;
};
export type RecRow = {
  id: string; name: string; kind: RecurringKind; type: TxnType; category: string; amount: number;
  day: number; month: number | null; start_date: string; tenure: number | null; annual_rate: number | string | null; loan_principal: number | string | null;
  scheme_code: number | null; scheme_name: string | null; units_held: number | string; held_invested: number | string;
  institution: string | null; product: string | null; compounding_frequency: Recurring["compoundingFrequency"] | null; payout_frequency: Recurring["payoutFrequency"] | null;
  maturity_amount: number | string | null; maturity_date: string | null; maturity_instruction: Recurring["maturityInstruction"] | null;
};

export const localDate = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };

export const TXN_COLS = "id,date,amount,type,category,merchant,mode,is_refund,recurring_id,account,split,annual_rate,tenure_months,institution,product,compounding_frequency,payout_frequency,maturity_amount,maturity_date,maturity_instruction,stock_symbol,stock_quantity,stock_unit_price,import_id,import_label,tags,trip_id";
export const toTxn = ({ is_refund, recurring_id, account, split, annual_rate, tenure_months, institution, product, compounding_frequency, payout_frequency, maturity_amount, maturity_date, maturity_instruction, stock_symbol, stock_quantity, stock_unit_price, import_id, import_label, tags, trip_id, ...r }: TxnRow): Txn => ({
  ...r, amount: Number(r.amount), date: new Date(r.date), isRefund: !!is_refund || undefined, recurringId: recurring_id ?? undefined, account: account ?? undefined,
  annualRate: annual_rate == null ? undefined : Number(annual_rate), tenureMonths: tenure_months ?? undefined,
  institution: institution ?? undefined, product: product ?? undefined, compoundingFrequency: compounding_frequency ?? undefined, payoutFrequency: payout_frequency ?? undefined,
  maturityAmount: maturity_amount == null ? undefined : Number(maturity_amount), maturityDate: maturity_date ? localDate(maturity_date) : undefined, maturityInstruction: maturity_instruction ?? undefined,
  stockSymbol: stock_symbol ?? undefined, stockQuantity: stock_quantity == null ? undefined : Number(stock_quantity), stockUnitPrice: stock_unit_price == null ? undefined : Number(stock_unit_price),
  split: split?.length ? split : undefined, importId: import_id ?? undefined, importLabel: import_label ?? undefined,
  tags: tags?.length ? tags : undefined, tripId: trip_id ?? undefined,
});
export const fromTxn = (t: Txn) => ({
  id: t.id || undefined, date: t.date.toISOString(), amount: t.amount, type: t.type, category: t.category, merchant: t.merchant, mode: t.mode, is_refund: t.isRefund ?? false,
  recurring_id: t.recurringId ?? null, account: t.account ?? null, split: t.split?.length ? t.split : null,
  annual_rate: t.annualRate ?? null, tenure_months: t.tenureMonths ?? null, institution: t.institution ?? null, product: t.product ?? null,
  compounding_frequency: t.compoundingFrequency ?? null, payout_frequency: t.payoutFrequency ?? null, maturity_amount: t.maturityAmount ?? null,
  maturity_date: t.maturityDate ? ymd(t.maturityDate) : null, maturity_instruction: t.maturityInstruction ?? null,
  stock_symbol: t.stockSymbol ?? null, stock_quantity: t.stockQuantity ?? null, stock_unit_price: t.stockUnitPrice ?? null,
  import_id: t.importId ?? null, import_label: t.importLabel?.slice(0, 120) ?? null,
  tags: t.tags ?? [], trip_id: t.tripId ?? null,
});
export const toRec = (r: RecRow): Recurring => ({
  id: r.id, name: r.name, kind: r.kind, type: r.type, category: r.category, amount: Number(r.amount), day: r.day,
  month: r.month ?? undefined, start: localDate(r.start_date), tenure: r.tenure ?? undefined,
  annualRate: r.annual_rate == null ? undefined : Number(r.annual_rate), loanPrincipal: r.loan_principal == null ? undefined : Number(r.loan_principal),
  institution: r.institution ?? undefined, product: r.product ?? undefined, compoundingFrequency: r.compounding_frequency ?? undefined, payoutFrequency: r.payout_frequency ?? undefined,
  maturityAmount: r.maturity_amount == null ? undefined : Number(r.maturity_amount), maturityDate: r.maturity_date ? localDate(r.maturity_date) : undefined, maturityInstruction: r.maturity_instruction ?? undefined,
  schemeCode: r.scheme_code ?? undefined, schemeName: r.scheme_name ?? undefined,
  unitsHeld: Number(r.units_held) || undefined, heldInvested: Number(r.held_invested) || undefined,
});

export type TripRow = { id: string; name: string; destination: string | null; starts_on: string | null; ends_on: string | null; budget: number | string | null; user_id: string; trip_members?: { user_id: string }[] };
export const toTrip = (r: TripRow): Trip => ({ id: r.id, name: r.name, destination: r.destination ?? undefined,
  startsOn: r.starts_on ? localDate(r.starts_on) : undefined, endsOn: r.ends_on ? localDate(r.ends_on) : undefined, budget: r.budget == null ? undefined : Number(r.budget),
  createdBy: r.user_id, members: [...new Set([r.user_id, ...(r.trip_members ?? []).map((m) => m.user_id)])] });
