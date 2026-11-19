import { paidFor, type Store } from "./model";

export function financeTotals(store: Store, start: string, end: string) {
  const inPeriod = (date: string) => date >= start && date <= end;
  const appointments = store.appointments.filter(a => inPeriod(a.date) && !["cancelled", "absent"].includes(a.status));
  const priced = appointments.filter(a => !a.pricePending);
  return {
    expected: priced.reduce((sum, a) => sum + a.price, 0),
    received: store.payments.filter(p => inPeriod(p.date)).reduce((sum, p) => sum + p.amount, 0),
    refunded: (store.refunds ?? []).filter(r => inPeriod(r.date)).reduce((sum, r) => sum + r.amount, 0),
    spent: store.expenses.filter(e => inPeriod(e.date)).reduce((sum, e) => sum + e.amount, 0),
    pending: priced.reduce((sum, a) => sum + Math.max(0, a.price - paidFor(store, a.id)), 0),
    undefinedPrices: appointments.filter(a => a.pricePending).length,
  };
}
