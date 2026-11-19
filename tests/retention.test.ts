import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemo, type Appointment } from '../src/lib/model';
import { absenceTone, clientReturns, completedVisits, daysBetween, frequentClients, intervalTone, nearbyVisits, returnContext, returnReceipt } from '../src/lib/retention';
import { deleteLocally } from '../src/lib/deletion';
import { financeTotals } from '../src/lib/finance';
import { monthlySummary } from '../src/lib/calendar';
import { DEFAULT_TEMPLATES, RETURN_FIELDS, renderReturnMessage, validTemplate } from '../src/lib/message-templates';
import { commandSchema } from '../src/lib/commands';

test('a return due in 30 days removes the 15-day alert; only completed visits start the clock', () => {
  const s = createDemo('2026-11-18'), a = s.appointments[0]; s.clients = s.clients.slice(0, 1); s.appointments = [{ ...a, date: '2026-11-03', status: 'completed' }];
  assert.equal(clientReturns(s, '2026-11-17').waiting.length, 0);
  assert.equal(clientReturns(s, '2026-11-18').waiting.length, 1);
  assert.equal(clientReturns(s, '2026-11-18').followups.length, 1);
  s.appointments.push({ ...a, id: 'future', date: '2026-12-18', status: 'scheduled' });
  assert.equal(clientReturns(s, '2026-11-18').waiting.length, 0);
  s.appointments[1].status = 'cancelled'; assert.equal(clientReturns(s, '2026-11-18').waiting.length, 1);
  s.appointments[0].status = 'absent'; assert.equal(clientReturns(s, '2026-11-18').waiting.length, 0);
});

test('absence begins after day 26, respects settings, and excludes deleted clients and future visits', () => {
  const s = createDemo('2026-11-18'), a = s.appointments[0]; s.clients = s.clients.slice(0, 1); s.appointments = [{ ...a, date: '2026-10-23', status: 'completed' }];
  assert.equal(clientReturns(s, '2026-11-18').inactive.length, 0);
  assert.equal(clientReturns(s, '2026-11-19').inactive[0].days, 27);
  assert.equal(clientReturns(s, '2026-11-19').followups.length, 1);
  s.retention = { inactiveAfterDays: 30 }; assert.equal(clientReturns(s, '2026-11-19').inactive.length, 0);
  s.retention = { inactiveAfterDays: 26 }; s.clients[0].deletedAt = '2026-11-19'; assert.equal(clientReturns(s, '2026-11-19').waiting.length, 0);
});

test('timeline colors use real calendar days across DST and leap years with inclusive boundaries', () => {
  assert.equal(daysBetween('2024-02-28', '2024-03-01'), 2);
  assert.equal(daysBetween('2026-03-01', '2026-03-22'), 21);
  assert.deepEqual([0, 20, 21, 22, 25, 26, 40].map(intervalTone), ['green', 'green', 'green', 'yellow', 'yellow', 'red', 'red']);
  assert.deepEqual([0, 20, 21, 22, 25, 26, 40].map(absenceTone), ['blue', 'blue', 'yellow', 'yellow', 'yellow', 'red', 'red']);
});

test('short-interval advice checks both neighbors for any procedure, but not cancellations or its own record', () => {
  const s = createDemo('2026-11-18'), a = s.appointments[0];
  s.appointments = [{ ...a, id: 'before', date: '2026-11-05', status: 'completed' }, { ...a, id: 'after', date: '2026-11-25', status: 'scheduled', procedures: [s.procedures[1]] }, { ...a, id: 'cancelled', date: '2026-11-21', status: 'cancelled' }];
  assert.deepEqual(nearbyVisits(s, a.clientId, '2026-11-22', 'draft').map(row => [row.appointment.id, row.days]), [['before', 17], ['after', 3]]);
  s.appointments = s.appointments.slice(0, 1);
  assert.equal(nearbyVisits(s, a.clientId, '2026-11-25', 'draft').length, 0);
  assert.equal(nearbyVisits(s, a.clientId, '2026-11-05', 'before').length, 0);
});

test('ranking counts completed visits, preserves zero-day intervals and filters periods and deleted clients', () => {
  const s = createDemo('2026-11-18'), a = s.appointments[0]; s.clients = s.clients.slice(0, 2);
  s.appointments = [{ ...a, id: 'first', date: '2026-10-01', status: 'completed' }, { ...a, id: 'second', date: '2026-10-22', status: 'completed' }, { ...a, id: 'third', clientId: s.clients[1].id, date: '2026-11-01', status: 'completed' }, { ...a, id: 'fourth', date: '2026-11-01', status: 'cancelled' }];
  const rank = frequentClients(s, '', '2026-11-18'); assert.equal(rank[0].count, 2); assert.equal(rank[0].average, 21);
  assert.equal(frequentClients(s, '2026-11-01', '2026-11-18')[0].client.id, s.clients[1].id);
  s.clients[0].deletedAt = 'now'; assert.equal(frequentClients(s, '', '2026-11-18').length, 1);
});

test('manual return messages keep their mark as days pass, but expire after a new visit or changed contact', () => {
  const s = createDemo('2026-11-18'), a = { ...s.appointments[0], date: '2026-10-01', status: 'completed' } as Appointment; s.clients = s.clients.slice(0, 1); s.appointments = [a];
  const entry = clientReturns(s, '2026-11-18').inactive[0], context = returnContext(s, entry);
  s.returnMessages = [{ clientId: entry.client.id, appointmentId: a.id, context: { business: context.business, procedures: context.procedures, date: context.date, phone: context.phone, client: context.client }, sentAt: '2026-11-18T12:00:00Z' }];
  assert.ok(returnReceipt(s, clientReturns(s, '2026-11-19').inactive[0]));
  const text = renderReturnMessage(context, 48, DEFAULT_TEMPLATES.return); assert.match(text, /48 dias/); assert.match(text, /01\/10\/2026/);
  assert.ok(validTemplate(DEFAULT_TEMPLATES.return, RETURN_FIELDS)); assert.equal(validTemplate('{saldo}', RETURN_FIELDS), false);
  assert.equal(commandSchema.safeParse({ type: 'messages.templates', templates: DEFAULT_TEMPLATES }).success, true);
  s.clients[0].phone = ''; assert.equal(returnReceipt(s, clientReturns(s, '2026-11-19').inactive[0]), undefined);
});

test('deletion preserves the original receipt and accounts for the refund in its own month', () => {
  const s = createDemo('2026-11-18'), a = { ...s.appointments[0], date: '2026-10-01', status: 'completed' } as Appointment;
  s.appointments = [a]; s.payments = [{ id: 'payment', appointmentId: a.id, date: '2026-10-01', amount: 7000, method: 'Pix', kind: 'deposit' }]; s.expenses = [];
  const next = deleteLocally(s, [a], [{ id: 'refund', appointmentId: a.id, date: '2026-11-18', method: 'Dinheiro' }]);
  assert.equal(next.appointments.length, 0); assert.equal(next.payments[0].amount, 7000); assert.equal(next.payments[0].deletedAppointment, true);
  assert.deepEqual(monthlySummary(next), [{ month: '2026-10', completed: 0, received: 7000, refunded: 0 }, { month: '2026-11', completed: 0, received: 0, refunded: 7000 }]);
  assert.equal(financeTotals(next, '2026-11-01', '2026-11-30').refunded, 7000);
});
