import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemo, type Appointment } from '../src/lib/model';
import { absenceTone, clientLongIntervals, clientTimeline, clientReturns, completedVisits, intervalContext, intervalReceipt, daysBetween, frequentClients, intervalTone, nearbyVisits, returnContext, returnReceipt } from '../src/lib/retention';
import { deleteLocally } from '../src/lib/deletion';
import { financeTotals } from '../src/lib/finance';
import { monthlySummary } from '../src/lib/calendar';
import { DEFAULT_TEMPLATES, INTERVAL_FIELDS, RETURN_FIELDS, renderIntervalMessage, renderReturnMessage, validTemplate } from '../src/lib/message-templates';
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
  assert.deepEqual(monthlySummary(next).map(({month,completed,received,refunded})=>({month,completed,received,refunded})), [{ month: '2026-10', completed: 0, received: 7000, refunded: 0 }, { month: '2026-11', completed: 0, received: 0, refunded: 7000 }]);
  assert.equal(financeTotals(next, '2026-11-01', '2026-11-30').refunded, 7000);
});


test('long-interval alerts compare only the latest completed visit and nearest future booking with a configurable 25-day default', () => {
  const s = createDemo('2026-11-19'), a = s.appointments[0]; s.clients = s.clients.slice(0, 1);
  s.appointments = [{...a,id:'last',date:'2026-11-01',status:'completed'}, {...a,id:'next',date:'2026-11-26',status:'scheduled'}, {...a,id:'later',date:'2026-12-30',status:'scheduled'}];
  assert.equal(clientLongIntervals(s,'2026-11-19').length,0);
  s.appointments[1].date='2026-11-27';
  const entry=clientLongIntervals(s,'2026-11-19')[0]; assert.equal(entry.interval,26); assert.equal(entry.next.id,'next'); assert.equal(entry.days,18);
  assert.equal(clientReturns(s,'2026-11-19').followups.length,0);
  s.retention={inactiveAfterDays:26,longIntervalDays:26}; assert.equal(clientLongIntervals(s,'2026-11-19').length,0);
  s.retention.longIntervalDays=24; s.appointments[1].date='2026-11-26'; assert.equal(clientLongIntervals(s,'2026-11-19')[0].interval,25);
  s.retention.longIntervalDays=25; s.appointments[1].date='2026-11-27';
  s.appointments.push({...s.appointments[1],id:'another-next'}); assert.equal(clientLongIntervals(s,'2026-11-19')[0].next.id,'another-next');
  s.appointments.push({...a,id:'recent',date:'2026-11-10',status:'completed',procedures:[s.procedures[1]]});
  assert.equal(clientLongIntervals(s,'2026-11-19').length,0);
  s.appointments.at(-1)!.status='absent'; assert.equal(clientLongIntervals(s,'2026-11-19').length,1);
  s.clients[0].deletedAt='now'; assert.equal(clientLongIntervals(s,'2026-11-19').length,0);
  delete s.clients[0].deletedAt; s.appointments=s.appointments.filter(a=>a.status!=='completed'); assert.equal(clientLongIntervals(s,'2026-11-19').length,0);
});

test('client profile puts future bookings in chronological order and measures their intervals without duplicating history', () => {
  const s=createDemo('2026-11-19'), a=s.appointments[0];
  s.appointments=[{...a,id:'later',date:'2026-12-20',status:'scheduled'},{...a,id:'last',date:'2026-11-01',status:'completed'},{...a,id:'next',date:'2026-11-23',status:'scheduled'},{...a,id:'cancelled',date:'2026-12-01',status:'cancelled'},{...a,id:'older',date:'2026-10-01',status:'completed'}];
  let timeline=clientTimeline(s,a.clientId,'2026-11-19','12:00');
  assert.deepEqual(timeline.upcoming.map(r=>[r.appointment.id,r.previous?.id,r.days]),[['next','last',22],['later','next',27]]);
  assert.deepEqual(timeline.completed.map(a=>a.id),['last','older']); assert.deepEqual(timeline.others.map(a=>a.id),['cancelled']);
  s.appointments=s.appointments.filter(a=>a.status!=='completed'); timeline=clientTimeline(s,a.clientId,'2026-11-19'); assert.equal(timeline.upcoming[0].days,null);
  s.appointments.push({...a,id:'same-day',date:'2026-11-23',status:'scheduled',time:'23:00',duration:30});
  assert.deepEqual(clientTimeline(s,a.clientId,'2026-11-19').upcoming.map(r=>r.days),[null,0,27]);
});

test('interval invitations use their own template and receipt, invalidating changed bookings but keeping marks as days pass', () => {
  const s=createDemo('2026-11-19'), a=s.appointments[0]; s.clients=s.clients.slice(0,1);
  s.appointments=[{...a,id:'last',date:'2026-11-01',status:'completed'},{...a,id:'next',date:'2026-12-01',status:'scheduled'}];
  const entry=clientLongIntervals(s,'2026-11-19')[0], context=intervalContext(s,entry);
  const text=renderIntervalMessage(context,entry.days,DEFAULT_TEMPLATES.longInterval);
  assert.match(text,/30 dias/); assert.match(text,/01\/12\/2026/); assert.match(text,/mais um atendimento entre essas datas/); assert.doesNotMatch(text,/antecipar/);
  assert.ok(validTemplate(DEFAULT_TEMPLATES.longInterval,INTERVAL_FIELDS)); assert.equal(validTemplate('{saldo}',INTERVAL_FIELDS),false);
  s.intervalMessages=[{clientId:entry.client.id,appointmentId:entry.next.id,context,sentAt:'2026-11-19T12:00:00Z'}];
  assert.ok(intervalReceipt(s,clientLongIntervals(s,'2026-11-20')[0])); assert.equal(returnReceipt(s,entry),undefined);
  s.appointments[1].time='21:00'; assert.equal(intervalReceipt(s,clientLongIntervals(s,'2026-11-20')[0]),undefined);
  assert.match(renderIntervalMessage({...context,nextTimeUnknown:true},entry.days,'{horario_proximo_atendimento}'),/a definir/);
  assert.equal(commandSchema.safeParse({type:'messages.templates',templates:{...DEFAULT_TEMPLATES,longInterval:'{senha}'}}).success,false);
});


test('long-interval settings validate whole days within the configurable range and accept older saves', () => {
  const command={type:'retention.settings',inactiveAfterDays:26};
  assert.ok(commandSchema.safeParse(command).success);
  for (const longIntervalDays of [1,25,365]) assert.ok(commandSchema.safeParse({...command,longIntervalDays}).success);
  for (const longIntervalDays of [0,366,25.5,null,'25']) assert.equal(commandSchema.safeParse({...command,longIntervalDays}).success,false);
});
