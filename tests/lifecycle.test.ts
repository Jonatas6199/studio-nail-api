import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDemo,paidFor} from '../src/lib/model';
import {allocateAdditionalPayments} from '../src/lib/additional';
import {financeTotals} from '../src/lib/finance';
import {clientFollowupLists,intervalContext,returnContext} from '../src/lib/retention';
import {DEFAULT_TEMPLATES,TEMPLATE_FIELDS,renderMessage,validTemplate} from '../src/lib/message-templates';
import {commandSchema} from '../src/lib/commands';

test('additional services increase the appointment total, while partial receipts pay the base first and corrections recalculate the split',()=>{
 let s=createDemo('2026-11-19');const a={...s.appointments[0],price:12000,additionalPrice:2000};s.appointments=[a];s.expenses=[];
 s.payments=[{id:'first',appointmentId:a.id,date:'2026-11-19',amount:6000,method:'Pix',kind:'deposit'},{id:'second',appointmentId:a.id,date:'2026-11-19',amount:4000,method:'Pix',kind:'balance'},{id:'third',appointmentId:a.id,date:'2026-11-19',amount:2000,method:'Pix',kind:'balance'}];
 s=allocateAdditionalPayments(s);assert.deepEqual(s.payments.map(p=>p.additionalAmount??0),[0,0,2000]);assert.equal(paidFor(s,a.id),12000);
 assert.equal(financeTotals(s,'2026-11-01','2026-11-30').received,12000);assert.equal(financeTotals(s,'2026-11-01','2026-11-30').pending,0);
 s.payments[0].amount=5000;s=allocateAdditionalPayments(s);assert.deepEqual(s.payments.map(p=>p.additionalAmount??0),[0,0,1000]);assert.equal(financeTotals(s,'2026-11-01','2026-11-30').pending,1000);
});

test('manual follow-up receipts move only matching notices to the archive and changes reactivate them',()=>{
 const s=createDemo('2026-11-19'),a=s.appointments[0];s.clients=s.clients.slice(0,2);
 s.appointments=[{...a,id:'return-last',date:'2026-10-01',status:'completed'},{...a,id:'interval-last',clientId:s.clients[1].id,date:'2026-11-01',status:'completed'},{...a,id:'next',clientId:s.clients[1].id,date:'2026-12-01',status:'scheduled'}];
 let lists=clientFollowupLists(s,'2026-11-19');assert.equal(lists.pendingReturns.length,1);assert.equal(lists.pendingIntervals.length,1);
 const r=lists.pendingReturns[0],i=lists.pendingIntervals[0];s.returnMessages=[{clientId:r.client.id,appointmentId:r.last.id,context:returnContext(s,r),sentAt:'2026-11-19T12:00:00Z'}];s.intervalMessages=[{clientId:i.client.id,appointmentId:i.next.id,context:intervalContext(s,i),sentAt:'2026-11-19T13:00:00Z'}];
 lists=clientFollowupLists(s,'2026-11-20');assert.equal(lists.pendingReturns.length+lists.pendingIntervals.length,0);assert.equal(lists.archived.length,2);assert.ok(s.clients.every(c=>!c.deletedAt));
 s.returnMessages=[];assert.equal(clientFollowupLists(s,'2026-11-20').pendingReturns.length,1);
 s.appointments[2].time='22:00';assert.equal(clientFollowupLists(s,'2026-11-20').pendingIntervals.length,1);
 s.returnMessages=[{clientId:r.client.id,appointmentId:r.last.id,context:returnContext(s,r),sentAt:'2026-11-19T12:00:00Z'}];s.appointments.push({...a,id:'new-return',date:'2026-10-20',status:'completed'});assert.equal(clientFollowupLists(s,'2026-11-20').pendingReturns.length,1);
});

test('aftercare and cancellation templates preserve the supplied links and accept additional-service fields',()=>{
 assert.match(DEFAULT_TEMPLATES.aftercare,/@ldalla\.naildesigner/);assert.match(DEFAULT_TEMPLATES.aftercare,/https:\/\/g\.page\/r\/CaGSubppxGQiEBM\/review/);
 for(const kind of ['aftercare','cancellation'] as const)assert.ok(validTemplate(DEFAULT_TEMPLATES[kind],TEMPLATE_FIELDS));
 assert.ok(commandSchema.safeParse({type:'messages.templates',templates:DEFAULT_TEMPLATES}).success);
 const context={client:'Teste',phone:'',date:'2026-11-19',time:'09:00',procedures:['Alinhamento'],price:12000,additionalPrice:2000,paid:12000,deposit:3000,address:'',business:'Ateliê'};
 assert.equal(renderMessage(context,'{valor_base} + {adicional} = {valor}'),'R$ 100,00 + R$ 20,00 = R$ 120,00');
});
