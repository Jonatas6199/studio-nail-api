import { test } from 'node:test';
import assert from 'node:assert/strict';
import { financeTotals } from '../src/lib/finance';
import { createDemo } from '../src/lib/model';

test('forecasts follow appointment dates while receipts follow payment dates without duplicating deposits', () => {
  const store = createDemo('2026-11-15'), base = store.appointments[0];
  store.appointments = [
    { ...base, id: 'november', date: '2026-11-10', price: 15000, status: 'completed' },
    { ...base, id: 'december', date: '2026-12-10', price: 20000, status: 'scheduled' },
    { ...base, id: 'cancelled', date: '2026-11-12', price: 12000, status: 'cancelled' },
    { ...base, id: 'absent', date: '2026-11-13', price: 4000, status: 'absent' },
    { ...base, id: 'unknown', date: '2026-11-14', price: 0, pricePending: true, status: 'scheduled' },
    { ...base, id: 'free', date: '2026-11-15', price: 0, status: 'completed' },
    { ...base, id: 'october', date: '2026-10-10', price: 19000, status: 'completed' },
  ];
  store.payments = [
    { id: 'older-deposit', appointmentId: 'november', amount: 5000, date: '2026-10-15', kind: 'deposit', method: 'Pix' },
    { id: 'partial-payment', appointmentId: 'november', amount: 3000, date: '2026-11-10', kind: 'balance', method: 'Pix' },
    { id: 'advance', appointmentId: 'december', amount: 7000, date: '2026-11-15', kind: 'deposit', method: 'Pix' },
    { id: 'retained', appointmentId: 'cancelled', amount: 2000, date: '2026-11-11', kind: 'deposit', method: 'Pix' },
    { id: 'late-payment', appointmentId: 'october', amount: 5000, date: '2026-11-01', kind: 'balance', method: 'Pix' },
  ];
  store.expenses = [
    { id: 'supplies', description: 'Insumos', amount: 2500, date: '2026-11-15', category: 'Insumos', method: 'Pix' },
    { id: 'older-expense', description: 'Insumos', amount: 9900, date: '2026-10-15', category: 'Insumos', method: 'Pix' },
  ];
  assert.deepEqual(financeTotals(store, '2026-11-01', '2026-11-30'), {
    expected: 15000, received: 17000, refunded: 0, spent: 2500, pending: 7000, undefinedPrices: 1,
  });
  assert.deepEqual(financeTotals(store, '2026-12-01', '2026-12-31'), {
    expected: 20000, received: 0, refunded: 0, spent: 0, pending: 13000, undefinedPrices: 0,
  });
});
