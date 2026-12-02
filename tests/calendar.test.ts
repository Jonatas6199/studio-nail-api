import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appointmentGaps,calendarEntries,monthDates,monthlySummary,shiftMonth} from '../src/lib/calendar';
import {createDemo,type Appointment} from '../src/lib/model';
import {DEFAULT_TEMPLATES,renderMessage,validTemplate} from '../src/lib/message-templates';
import {messageContext} from '../src/lib/whatsapp';

test('weekly entries interleave free slots and appointments in chronological order',()=>{
 const s=createDemo('2026-11-15');s.appointments=[{...s.appointments[1],time:'13:00',duration:60}];s.availability['2026-11-15']=['16:00','09:00','13:00','11:00'];
 const entries=calendarEntries(s,'2026-11-15',s.appointments);
 assert.deepEqual(entries.map(e=>[e.kind,e.time]),[['free','09:00'],['free','11:00'],['appointment','13:00'],['free','16:00']]);
});
test('gaps use the end of an overlapping group and ignore cancelled or unknown-time records',()=>{
 const s=createDemo('2026-11-15'),base=s.appointments[0];
 const appts:Appointment[]=[{...base,id:'a',time:'09:00',duration:180},{...base,id:'b',time:'10:00',duration:30},{...base,id:'c',time:'13:30',duration:60},{...base,id:'cancel',time:'12:00',duration:90,status:'cancelled'},{...base,id:'unknown',time:'00:00',duration:60,timeUnknown:true}];
 assert.deepEqual(appointmentGaps(appts),[{time:'12:00',end:'13:30',duration:90}]);
 assert.deepEqual(appointmentGaps([{...base,time:'09:00',duration:60},{...base,time:'10:00',duration:60}]),[]);
});
test('month navigation handles leap years and year boundaries with Monday-first grids',()=>{
 assert.equal(shiftMonth('2026-12-31',1),'2027-01-01');assert.equal(shiftMonth('2026-01-31',-1),'2025-12-01');
 const cells=monthDates('2024-02-15');assert.equal(cells.length,42);assert.equal(cells[0],'2024-01-29');assert.ok(cells.includes('2024-02-29'));
});
test('monthly totals count completed appointments separately from receipt dates, including deposits on cancellations',()=>{
 const s=createDemo('2026-11-15');s.appointments=s.appointments.slice(0,2);s.appointments[0].date='2025-12-31';s.appointments[0].status='completed';s.appointments[1].status='cancelled';
 s.payments=[{id:'p',appointmentId:s.appointments[1].id,amount:5000,date:'2026-01-01',kind:'deposit',method:'Pix'},{id:'zero',appointmentId:s.appointments[0].id,amount:0,date:'2026-02-01',kind:'deposit',method:'Pix'}];
 assert.deepEqual(monthlySummary(s).map(({month,completed,received,refunded})=>({month,completed,received,refunded})),[{month:'2025-12',completed:1,received:0,refunded:0},{month:'2026-01',completed:0,received:5000,refunded:0}]);
 assert.deepEqual(monthlySummary(s,'2026').map(({month,completed,received,refunded})=>({month,completed,received,refunded})),[{month:'2026-01',completed:0,received:5000,refunded:0}]);assert.deepEqual(monthlySummary(s,'2024'),[]);
});
test('custom templates render data without interpreting inserted braces and preserve unknown/free payment states',()=>{
 const s=createDemo('2026-11-15'),c=messageContext(s,s.appointments[1]);
 assert.ok(validTemplate(DEFAULT_TEMPLATES.confirmation));assert.ok(validTemplate('Olá {cliente}, até {data}!'));
 for(const value of ['','{senha}','Olá {cliente','x'.repeat(2001)])assert.equal(validTemplate(value),false);
 assert.equal(renderMessage({...c,client:'Nome {saldo}'},'{cliente}'),'Nome {saldo}');
 assert.match(renderMessage({...c,pricePending:true,price:0,paid:0,deposit:0},'{valor} {pagamento}'),/a definir/);
 assert.doesNotMatch(renderMessage({...c,pricePending:true,price:0,paid:0,deposit:0},'{pagamento}'),/sem cobrança|integral/);
 assert.match(renderMessage({...c,price:0,paid:0,deposit:0},'{pagamento}'),/sem cobrança/);
});
