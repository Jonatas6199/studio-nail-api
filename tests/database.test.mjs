import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { addDays } from "../src/lib/model.ts";
import { clientLongIntervals, intervalContext, intervalReceipt } from "../src/lib/retention.ts";
import { messageContext, messageReceipt } from "../src/lib/whatsapp.ts";
import {replaceWeeklyAvailability} from '../src/lib/availability.ts';
import {calendarEntries} from '../src/lib/calendar.ts';

const owner = randomUUID(), other = randomUUID(), disabled = randomUUID();
const customer = randomUUID(), procedure = randomUUID(), appointment = randomUUID();
const db = new PGlite();
let revision = 0;
before(async () => {
  await db.exec("create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; grant usage on schema public,auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated;");
  const directory = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(directory)).filter(f => f.endsWith(".sql")).sort()) await db.exec(await readFile(new URL(file,directory), "utf8"));
  for (const id of [owner, other, disabled]) {
    await db.query("insert into auth.users(id) values($1)", [id]);
    await db.query("insert into public.nail_accounts(owner_id,active) values($1,$2)", [id, id !== disabled]);
  }
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.exec("set role authenticated");
});
after(async () => { await db.close(); });
async function as(id) { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); await db.exec("set role authenticated"); }
async function apply(command, request = randomUUID(), expected = revision) {
  const result = await db.query("select public.nail_apply_command($1,$2,$3::jsonb) as result", [request, expected, JSON.stringify(command)]);
  revision = Number(result.rows[0].result.revision);
  return result.rows[0].result.data;
}
const base = () => ({ id: appointment, clientId: customer, date: "2026-11-11", time: "09:00", duration: 90, procedures: [{ id: procedure, name: "Tentativa de alterar o nome", price: 1, duration: 5 }], price: 13500, notes: "", status: "scheduled", overlapConfirmed: false });

test("owner can save a client and procedure, while foreign users and anonymous requests are isolated", async () => {
  await apply({ type: "client.save", client: { id: customer, name: "Cliente de teste", phone: "", notes: "", color: "sand" } });
  await apply({ type: "procedure.save", procedure: { id: procedure, name: "Manutenção em gel", description: "", price: 12000, duration: 90, active: true } });
  await as(other);
  assert.equal((await db.query("select * from public.nail_clients")).rows.length, 0);
  assert.equal((await db.query("select public.nail_read_workspace() as result")).rows[0].result.data.clients.length, 0);
  await assert.rejects(db.query("insert into public.nail_clients(owner_id,id,name) values($1,$2,'Não permitido')", [owner, randomUUID()]), /permission denied/);
  await db.exec("reset role; set role anon");
  await assert.rejects(db.query("select public.nail_read_workspace()"), /permission denied/);
  await as(disabled);
  await assert.rejects(db.query("select public.nail_read_workspace()"), /ACCOUNT_NOT_ALLOWED/);
  await as(owner);
});

test("appointment snapshots come from the database and a deposit plus retry is recorded only once", async () => {
  const request = randomUUID(); const expected = revision;
  const command = { type: "appointment.save", appointment: base(), payment: { id: randomUUID(), appointmentId: appointment, amount: 3000, date: "2026-11-11", method: "Pix", kind: "deposit" } };
  const data = await apply(command, request);
  assert.equal(data.appointments[0].price, 13500);
  assert.deepEqual(data.appointments[0].procedures[0], { id: procedure, name: "Manutenção em gel", price: 12000, duration: 90 });
  const retried = await apply(command, request, expected);
  assert.equal(retried.payments.length, 1);
  assert.equal(retried.payments[0].amount, 3000);
  await assert.rejects(apply({ ...command, payment: { ...command.payment, amount: 4000 } }, request), /REQUEST_REUSED/);
});

test("overlap needs confirmation, while adjacent time ranges are permitted", async () => {
  const adjacent = { ...base(), id: randomUUID(), time: "10:30" };
  await apply({ type: "appointment.save", appointment: adjacent });
  const overlapping = { ...base(), id: randomUUID(), time: "10:00" };
  await assert.rejects(apply({ type: "appointment.save", appointment: overlapping }), /OVERLAP/);
  const data = await apply({ type: "appointment.save", appointment: { ...overlapping, overlapConfirmed: true } });
  assert.equal(data.appointments.length, 3);
});

test("stale revisions cannot overwrite a change made by another tab", async () => {
  await assert.rejects(apply({ type: "business.save", business: { name: "Sobrescrita", professional: "Teste", phone: "" } }, randomUUID(), revision - 1), /STALE_REVISION/);
});

test("historical snapshots survive price changes and received amounts cannot be reduced away", async () => {
  await apply({ type: "procedure.save", procedure: { id: procedure, name: "Novo nome", description: "", price: 20000, duration: 120, active: true } });
  const data = await apply({ type: "appointment.save", appointment: { ...base(), notes: "Histórico preservado", overlapConfirmed: true } });
  const saved = data.appointments.find(a => a.id === appointment);
  assert.equal(saved.procedures[0].name, "Manutenção em gel");
  assert.equal(saved.procedures[0].price, 12000);
  await assert.rejects(apply({ type: "appointment.save", appointment: { ...base(), price: 2999, overlapConfirmed: true } }), /PRICE_BELOW_PAID/);
});

test("payments above the balance are rejected and cancellation preserves previous receipts", async () => {
  await assert.rejects(apply({ type: "payment.add", payment: { id: randomUUID(), appointmentId: appointment, amount: 10501, date: "2026-11-11", method: "Pix", kind: "balance" } }), /PAYMENT_EXCEEDS_TOTAL/);
  const request = randomUUID(); const expected = revision;
  const command = { type: "payment.add", payment: { id: randomUUID(), appointmentId: appointment, amount: 10500, date: "2026-11-11", method: "Dinheiro", kind: "balance" } };
  await apply(command, request);
  const retried = await apply(command, request, expected);
  assert.equal(retried.payments.reduce((s,p) => s + p.amount, 0), 13500);
  const cancelled = await apply({ type: "appointment.status", id: appointment, status: "cancelled" });
  assert.equal(cancelled.payments.length, 2);
  await assert.rejects(apply({ type: "payment.add", payment: { id: randomUUID(), appointmentId: appointment, amount: 1, date: "2026-11-11", method: "Pix", kind: "balance" } }), /INACTIVE_APPOINTMENT/);
  await assert.rejects(apply({ type: "appointment.status", id: appointment, status: "scheduled" }), /OVERLAP/);
});

test("availability changes only selected days and never remove booked appointments", async () => {
  await apply({ type: "availability.save", days: [{ date: "2026-11-11", times: ["09:00", "13:00", "16:00"] }, { date: "2026-11-18", times: ["11:00", "16:00"] }] });
  const data = await apply({ type: "availability.save", days: [{ date: "2026-11-11", times: [] }] });
  assert.deepEqual(data.availability["2026-11-18"], ["11:00", "16:00"]);
  assert.deepEqual(data.availability["2026-11-11"], []);
  assert.equal(data.appointments.length, 3);
  await assert.rejects(apply({ type: "availability.save", days: [{ date: "2026-11-18", times: ["99:00"] }] }), /INVALID_TIMES/);
});

test("an inline client and appointment are rolled back together when the deposit is invalid", async () => {
  const inline = randomUUID(); const a = { ...base(), id: randomUUID(), clientId: inline, time: "18:00" };
  await assert.rejects(apply({ type: "appointment.save", appointment: a, client: { id: inline, name: "Não deve persistir", phone: "", notes: "", color: "sand" }, payment: { id: randomUUID(), appointmentId: a.id, amount: 99999, date: "2026-11-11", method: "Pix", kind: "deposit" } }), /PAYMENT_EXCEEDS_TOTAL/);
  assert.equal((await db.query("select * from public.nail_clients where id = $1", [inline])).rows.length, 0);
});

test("foreign procedure and appointment references cannot cross owner boundaries", async () => {
  await as(other);
  await assert.rejects(apply({ type: "payment.add", payment: { id: randomUUID(), appointmentId: appointment, amount: 1, date: "2026-11-11", method: "Pix", kind: "balance" } }, randomUUID(), 0), /INVALID_APPOINTMENT/);
  await assert.rejects(apply({ type: "appointment.save", appointment: { ...base(), id: randomUUID() } }, randomUUID(), 0), /PROCEDURE_UNAVAILABLE/);
  await as(owner);
});

let messageAppointment;
test("manual message receipts validate current data, survive retries, and become stale after rescheduling", async () => {
  const a={...base(),id:randomUUID(),date:"2026-12-15"}; messageAppointment=a.id;
  let data=await apply({type:"appointment.save",appointment:a});
  data=await apply({type:"business.save",business:{name:"Ateliê",professional:"Teste",phone:"",address:"Rua das Flores, 10"}});
  assert.equal(data.business.address,"Rua das Flores, 10");
  const current=data.appointments.find(x=>x.id===a.id); const context=messageContext(data,current);
  await assert.rejects(apply({type:"message.sent",appointmentId:a.id,kind:"reminder",context:{...context,price:1},sent:true}),/MESSAGE_CHANGED/);
  const command={type:"message.sent",appointmentId:a.id,kind:"reminder",context,sent:true};
  const request=randomUUID(), expected=revision;
  data=await apply(command,request); data=await apply(command,request,expected);
  assert.equal(data.messages.length,1); assert.ok(messageReceipt(data,current,"reminder"));
  data=await apply({type:"appointment.save",appointment:{...a,time:"10:00"}});
  assert.equal(messageReceipt(data,data.appointments.find(x=>x.id===a.id),"reminder"),undefined);
  await as(other); await assert.rejects(apply(command,randomUUID(),0),/INVALID_APPOINTMENT/); await as(owner);
});

const subscription={endpoint:"https://web.push.apple.com/test-only",keys:{p256dh:"B"+"a".repeat(86),auth:"a".repeat(22)}};
test("notification settings isolate users and the worker has no workspace access", async () => {
  await db.query("select public.nail_push_subscription('save',$1::jsonb)",[JSON.stringify(subscription)]);
  await as(other);
  const result=await db.query("select public.nail_push_subscription('test',$1::jsonb) as sub",[JSON.stringify(subscription)]);
  assert.equal(result.rows[0].sub,null);
  await assert.rejects(db.query("select public.nail_claim_push()"),/permission denied/);
  await db.exec("reset role; set role nail_push_worker");
  await assert.rejects(db.query("select * from public.nail_clients"),/permission denied/);
  await assert.rejects(db.query("select public.nail_read_workspace()"),/permission denied/);
  await as(owner);
});

test("scheduled push obeys the 07:00 boundary, leases jobs, deduplicates delivery and respects manual sends", async () => {
  async function claim(now) {
    await db.exec("reset role; update public.nail_push_subscriptions set retry_after=now()-interval '1 minute'; set role nail_push_worker");
    return (await db.query("select public.nail_claim_push(20,$1::timestamptz) as jobs",[now])).rows[0].jobs;
  }
  assert.equal((await claim("2026-12-13T12:00:00Z")).length,0);
  assert.equal((await claim("2026-12-14T09:59:00Z")).length,0);
  let jobs=await claim("2026-12-14T10:00:00Z"); assert.equal(jobs.length,1); assert.equal(jobs[0].items.length,1);
  const leased=await db.query("select public.nail_claim_push(20,'2026-12-14T10:00:00Z') as jobs"); assert.equal(leased.rows[0].jobs.length,0);
  await db.query("select public.nail_complete_push($1,$2::jsonb,'delivered')",[jobs[0].id,JSON.stringify(jobs[0].items)]);
  assert.equal((await claim("2026-12-14T12:01:00Z")).length,0);
  await as(owner);
  let data=(await db.query("select public.nail_read_workspace() as workspace")).rows[0].workspace.data;
  let a=data.appointments.find(x=>x.id===messageAppointment);
  data=await apply({type:"appointment.save",appointment:{...a,time:"11:00"}});
  a=data.appointments.find(x=>x.id===messageAppointment);
  await apply({type:"message.sent",appointmentId:a.id,kind:"reminder",context:messageContext(data,a),sent:true});
  assert.equal((await claim("2026-12-14T12:01:00Z")).length,0);
  await as(owner);
  await apply({type:"message.sent",appointmentId:a.id,kind:"reminder",context:messageContext(data,a),sent:false});
  jobs=await claim("2026-12-14T12:01:00Z"); assert.equal(jobs.length,1);
  await db.query("select public.nail_complete_push($1,'[]'::jsonb,'expired')",[jobs[0].id]);
  assert.equal((await claim("2026-12-14T12:01:00Z")).length,0);
  await as(owner);
});

test("a deposit correction updates the same receipt, audits the old value and is idempotent", async () => {
  const before=(await db.query("select public.nail_read_workspace() as workspace")).rows[0].workspace.data;
  const payment=before.payments.find(p=>p.appointmentId===appointment&&p.kind==='deposit');
  const command={type:'payment.update',payment:{id:payment.id,amount:2500,date:'2026-11-10',method:'Dinheiro'}};
  const request=randomUUID(),expected=revision;
  let data=await apply(command,request);data=await apply(command,request,expected);
  assert.equal(data.payments.length,before.payments.length);assert.equal(data.payments.find(p=>p.id===payment.id).amount,2500);
  assert.equal(data.payments.find(p=>p.id===payment.id).date,'2026-11-10');assert.equal(data.payments.find(p=>p.id===payment.id).kind,'deposit');
  await db.exec('reset role');const audit=(await db.query('select previous_values from public.nail_requests where owner_id=$1 and request_id=$2',[owner,request])).rows[0].previous_values;assert.equal(audit.amount,3000);await as(owner);
  await assert.rejects(apply({...command,payment:{...command.payment,amount:3001}}),/PAYMENT_EXCEEDS_TOTAL/);
  data=await apply({...command,payment:{...command.payment,amount:0}});assert.equal(data.payments.find(p=>p.id===payment.id).amount,0);
  await as(other);await assert.rejects(apply(command,randomUUID(),0),/INVALID_PAYMENT/);await as(owner);
});

test("unknown historical times and prices remain explicit and can be filled later",async()=>{
  const a={...base(),id:randomUUID(),date:'2026-07-03',time:'00:00',timeUnknown:true,price:0,pricePending:true};
  let data=await apply({type:'appointment.save',appointment:a});let saved=data.appointments.find(v=>v.id===a.id);
  assert.equal(saved.pricePending,true);assert.equal(saved.timeUnknown,true);
  const context=messageContext(data,saved);data=await apply({type:'message.sent',appointmentId:a.id,kind:'confirmation',sent:true,context});assert.ok(messageReceipt(data,saved,'confirmation'));
  data=await apply({type:'appointment.save',appointment:{...a,time:'09:00',timeUnknown:false,price:12000,pricePending:false}});saved=data.appointments.find(v=>v.id===a.id);
  assert.equal(saved.pricePending,undefined);assert.equal(saved.timeUnknown,undefined);assert.equal(saved.price,12000);assert.equal(messageReceipt(data,saved,'confirmation'),undefined);
  data=await apply({type:'payment.add',payment:{id:randomUUID(),appointmentId:a.id,amount:12000,date:a.date,method:'Não informado',kind:'balance'}});assert.equal(data.payments.at(-1).method,'Não informado');
});

test('an appointment without a known start time never triggers a phone reminder',async()=>{
  await apply({type:'appointment.save',appointment:{...base(),id:randomUUID(),date:'2026-12-21',time:'00:00',timeUnknown:true,price:0,pricePending:true}});
  await db.query("select public.nail_push_subscription('save',$1::jsonb)",[JSON.stringify({...subscription,endpoint:'https://web.push.apple.com/unknown-time-test'})]);
  await db.exec('reset role; set role nail_push_worker');
  const jobs=(await db.query("select public.nail_claim_push(20,'2026-12-19T12:00:00Z') as jobs")).rows[0].jobs;
  assert.equal(jobs.length,0);await as(owner);
});

test('message templates persist per owner with revision control and reject unknown fields in the database',async()=>{
 const command={type:'messages.templates',templates:{confirmation:'Olá {cliente}, seu atendimento será em {data}.',reminder:'Até amanhã, {cliente}! {pagamento}'}};
 let data=await apply(command);assert.deepEqual(data.messageTemplates,command.templates);
 await assert.rejects(apply({...command,templates:{...command.templates,reminder:'{senha}'}}),/INVALID_TEMPLATE/);
 await as(other);const w=(await db.query('select public.nail_read_workspace() as w')).rows[0].w;assert.deepEqual(w.data.messageTemplates,{});
 await assert.rejects(apply(command,randomUUID(),w.revision-1),/STALE_REVISION/);await as(owner);
 data=await apply({type:'business.save',business:{name:'Nome atualizado',professional:'Teste',phone:''}});assert.deepEqual(data.messageTemplates,command.templates);
});

test('completion and partial payment commit together, roll back invalid amounts and survive retries',async()=>{
 const a={...base(),id:randomUUID(),date:'2020-05-10',price:10000};
 await apply({type:'appointment.save',appointment:a,payment:{id:randomUUID(),appointmentId:a.id,amount:3000,date:a.date,method:'Pix',kind:'deposit'}});
 const payment={id:randomUUID(),appointmentId:a.id,amount:7001,date:a.date,method:'Pix',kind:'balance'};
 await assert.rejects(apply({type:'appointment.complete',id:a.id,payment}),/PAYMENT_EXCEEDS_TOTAL/);
 let w=(await db.query('select public.nail_read_workspace() as w')).rows[0].w.data;
 assert.equal(w.appointments.find(x=>x.id===a.id).status,'scheduled');assert.equal(w.payments.filter(p=>p.appointmentId===a.id).length,1);
 const command={type:'appointment.complete',id:a.id,payment:{...payment,amount:2000}},key=randomUUID(),expected=revision;
 w=await apply(command,key);w=await apply(command,key,expected);
 assert.equal(w.appointments.find(x=>x.id===a.id).status,'completed');assert.equal(w.payments.filter(p=>p.appointmentId===a.id).reduce((n,p)=>n+p.amount,0),5000);
 await assert.rejects(apply({...command,payment:{...command.payment,id:randomUUID()}}),/ALREADY_COMPLETED/);
 const undefinedPrice={...base(),id:randomUUID(),date:'2020-05-11',price:0,pricePending:true};await apply({type:'appointment.save',appointment:undefinedPrice});
 await assert.rejects(apply({type:'appointment.complete',id:undefinedPrice.id,payment:{...payment,id:randomUUID(),appointmentId:undefinedPrice.id,amount:1}}),/INVALID_PAYMENT/);
 w=await apply({type:'appointment.complete',id:undefinedPrice.id});assert.equal(w.appointments.find(x=>x.id===undefinedPrice.id).status,'completed');
});

test('soft deletion requires the complete refund, preserves cash history, releases the slot and blocks further mutations',async()=>{
 const a={...base(),id:randomUUID(),date:'2020-06-10'},payment={id:randomUUID(),appointmentId:null,amount:4000,date:'2020-06-10',method:'Pix',kind:'deposit'};payment.appointmentId=a.id;
 await apply({type:'appointment.save',appointment:a,payment});
 await assert.rejects(apply({type:'appointment.delete',id:a.id}),/REFUND_REQUIRED/);
 const refund={id:randomUUID(),appointmentId:a.id,date:'2020-06-09',method:'Dinheiro'};
 await assert.rejects(apply({type:'appointment.delete',id:a.id,refund}),/INVALID_REFUND_DATE/);
 const command={type:'appointment.delete',id:a.id,refund:{...refund,date:'2020-06-11'}},key=randomUUID(),expected=revision;
 let w=await apply(command,key);w=await apply(command,key,expected);
 assert.equal(w.appointments.some(x=>x.id===a.id),false);assert.equal(w.payments.find(p=>p.id===payment.id).amount,4000);assert.equal(w.payments.find(p=>p.id===payment.id).deletedAppointment,true);
 assert.equal(w.refunds.filter(r=>r.appointmentId===a.id).length,1);assert.equal(w.refunds.find(r=>r.appointmentId===a.id).amount,4000);
 await assert.rejects(apply({type:'appointment.save',appointment:a}),/DELETED_APPOINTMENT/);
 await assert.rejects(apply({type:'appointment.status',id:a.id,status:'scheduled'}),/DELETED_APPOINTMENT/);
 await assert.rejects(apply({type:'payment.update',payment:{id:payment.id,amount:0,date:a.date,method:'Pix'}}),/DELETED_APPOINTMENT/);
 await apply({type:'appointment.save',appointment:{...a,id:randomUUID()}});
 await as(other);await assert.rejects(apply(command,randomUUID(),0),/INVALID_APPOINTMENT/);assert.equal((await db.query('select * from public.nail_refunds')).rows.length,0);await as(owner);
 await assert.rejects(db.query('select public.nail_delete_appointment($1,$2,null)',[owner,a.id]),/permission denied/);
});

test('client deletion verifies the displayed future appointments and rolls back the whole deletion if a refund is missing',async()=>{
 const c=randomUUID();await apply({type:'client.save',client:{id:c,name:'Cliente para excluir',phone:'',notes:'',color:'sand'}});
 const past={...base(),clientId:c,id:randomUUID(),date:'2020-07-01'},future={...base(),clientId:c,id:randomUUID(),date:'2099-07-01'},free={...base(),clientId:c,id:randomUUID(),date:'2099-07-02'};
 await apply({type:'appointment.save',appointment:past});await apply({type:'appointment.complete',id:past.id});
 await apply({type:'appointment.save',appointment:future,payment:{id:randomUUID(),appointmentId:future.id,amount:5000,date:'2020-07-01',method:'Pix',kind:'deposit'}});
 await apply({type:'appointment.save',appointment:free});
 await assert.rejects(apply({type:'client.delete',id:c,appointmentIds:[future.id],refunds:[]}),/STALE_DELETE_PLAN/);
 await assert.rejects(apply({type:'client.delete',id:c,appointmentIds:[future.id,free.id],refunds:[]}),/REFUND_REQUIRED/);
 let w=(await db.query('select public.nail_read_workspace() as w')).rows[0].w.data;
 assert.ok(w.appointments.some(a=>a.id===free.id));assert.equal(w.clients.find(x=>x.id===c).deletedAt,undefined);
 w=await apply({type:'client.delete',id:c,appointmentIds:[future.id,free.id],refunds:[{id:randomUUID(),appointmentId:future.id,date:'2020-07-02',method:'Pix'}]});
 assert.ok(w.clients.find(x=>x.id===c).deletedAt);assert.ok(w.appointments.some(a=>a.id===past.id));assert.equal(w.appointments.some(a=>a.id===future.id||a.id===free.id),false);
 assert.equal(w.refunds.find(r=>r.appointmentId===future.id).amount,5000);
 await assert.rejects(apply({type:'client.save',client:{id:c,name:'Reativar',phone:'',notes:'',color:'sand'}}),/DELETED_CLIENT/);
 await assert.rejects(apply({type:'appointment.save',appointment:{...free,id:randomUUID()}}),/DELETED_CLIENT/);
});

test('return messages validate the latest completed visit and contact while keeping a stable manual receipt',async()=>{
 const c=randomUUID();await apply({type:'client.save',client:{id:c,name:'Cliente de retorno',phone:'11999999999',notes:'',color:'sand'}});
 const first={...base(),id:randomUUID(),clientId:c,date:'2020-08-01'},last={...base(),id:randomUUID(),clientId:c,date:'2020-08-25'};
 await apply({type:'appointment.save',appointment:first});await apply({type:'appointment.complete',id:first.id});await apply({type:'appointment.save',appointment:last});let w=await apply({type:'appointment.complete',id:last.id});
 const a=w.appointments.find(x=>x.id===last.id),context={client:'Cliente de retorno',phone:'11999999999',date:a.date,procedures:a.procedures.map(p=>p.name),business:w.business.name};
 await assert.rejects(apply({type:'return.sent',clientId:c,appointmentId:first.id,context,sent:true}),/MESSAGE_CHANGED/);
 await assert.rejects(apply({type:'return.sent',clientId:c,appointmentId:last.id,context:{...context,client:'Outro nome'},sent:true}),/MESSAGE_CHANGED/);
 const command={type:'return.sent',clientId:c,appointmentId:last.id,context,sent:true},key=randomUUID(),expected=revision;w=await apply(command,key);w=await apply(command,key,expected);
 assert.equal(w.returnMessages.filter(m=>m.clientId===c).length,1);assert.equal(w.messages.some(m=>m.kind==='return'),false);
 await as(other);await assert.rejects(apply(command,randomUUID(),0),/DELETED_CLIENT/);await as(owner);
});

test('follow-up settings and the third template remain isolated and survive older two-template saves',async()=>{
 let w=await apply({type:'retention.settings',inactiveAfterDays:26});assert.equal(w.retention.inactiveAfterDays,26);
 await assert.rejects(apply({type:'retention.settings',inactiveAfterDays:0}),/INVALID_COMMAND/);
 w=await apply({type:'messages.templates',templates:{confirmation:'Oi {cliente}',reminder:'Até {data}',return:'{cliente}, {ultimo_procedimento} em {data_ultimo_atendimento}: {dias_sem_atendimento} dias.'}});
 const template=w.messageTemplates.return;w=await apply({type:'messages.templates',templates:{confirmation:'Olá {cliente}',reminder:'Até {data}'}});assert.equal(w.messageTemplates.return,template);
 await assert.rejects(apply({type:'messages.templates',templates:{confirmation:'Oi {cliente}',reminder:'Até {data}',return:'{senha}'}}),/INVALID_TEMPLATE/);
 await as(other);const data=(await db.query('select public.nail_read_workspace() as w')).rows[0].w.data;assert.equal(data.returnMessages.length,0);assert.equal(data.refunds.length,0);await as(owner);
 await db.exec('reset role; set role nail_push_worker');await assert.rejects(db.query('select * from public.nail_refunds'),/permission denied/);await as(owner);
});

test('the phone reminder worker skips deleted appointments while keeping active reminders',async()=>{
 const removed={...base(),id:randomUUID(),date:'2099-12-15',time:'09:00'},active={...base(),id:randomUUID(),date:'2099-12-15',time:'13:00'};
 await apply({type:'appointment.save',appointment:removed});await apply({type:'appointment.save',appointment:active});await apply({type:'appointment.delete',id:removed.id});
 await db.query("select public.nail_push_subscription('save',$1::jsonb)",[JSON.stringify({...subscription,endpoint:'https://web.push.apple.com/deletion-test'})]);
 await db.exec("reset role; update public.nail_push_subscriptions set retry_after=now()-interval '1 minute'; set role nail_push_worker");
 const jobs=(await db.query("select public.nail_claim_push(20,'2099-12-14T12:00:00Z') as jobs")).rows[0].jobs;
 assert.ok(jobs.some(job=>job.items.some(item=>item.appointmentId===active.id)));assert.equal(jobs.some(job=>job.items.some(item=>item.appointmentId===removed.id)),false);await as(owner);
});


test('interval invitations validate the nearest booking, isolate receipts and invalidate rescheduling',async()=>{
 const today=(await db.query("select to_char((now() at time zone 'America/Sao_Paulo')::date,'YYYY-MM-DD') as day")).rows[0].day;
 const c=randomUUID(); await apply({type:'client.save',client:{id:c,name:'Cliente de intervalo',phone:'11999991234',notes:'',color:'sand'}});
 const last={...base(),id:randomUUID(),clientId:c,date:addDays(today,-10),overlapConfirmed:true};
 const next={...base(),id:randomUUID(),clientId:c,date:addDays(today,16),overlapConfirmed:true};
 const later={...next,id:randomUUID(),date:addDays(today,60)};
 await apply({type:'appointment.save',appointment:last}); await apply({type:'appointment.complete',id:last.id}); await apply({type:'appointment.save',appointment:next});
 let w=await apply({type:'appointment.save',appointment:later}),entry=clientLongIntervals(w,today).find(e=>e.client.id===c),context=intervalContext(w,entry);
 assert.equal(context.intervalDays,26);
 const command={type:'interval.sent',clientId:c,appointmentId:next.id,context,sent:true};
 await assert.rejects(apply({...command,appointmentId:later.id}),/MESSAGE_CHANGED/);
 await assert.rejects(apply({...command,context:{...context,nextTime:'22:00'}}),/MESSAGE_CHANGED/);
 const key=randomUUID(),expected=revision; w=await apply(command,key); w=await apply(command,key,expected);
 assert.equal(w.intervalMessages.filter(m=>m.clientId===c).length,1); assert.ok(intervalReceipt(w,entry)); assert.equal(w.messages.some(m=>m.kind==='interval'),false);
 w=await apply({type:'messages.templates',templates:{confirmation:'Oi {cliente}',reminder:'Até {data}',longInterval:'{cliente}: {intervalo_dias} dias entre {data_ultimo_atendimento} e {data_proximo_atendimento} às {horario_proximo_atendimento}. Vamos fazer mais um atendimento?'}});
 const saved=w.messageTemplates.longInterval;
 w=await apply({type:'messages.templates',templates:{confirmation:'Olá {cliente}',reminder:'Até {data}'}}); assert.equal(w.messageTemplates.longInterval,saved);
 await assert.rejects(apply({type:'messages.templates',templates:{confirmation:'Oi {cliente}',reminder:'Até {data}',longInterval:'{saldo}'}}),/INVALID_TEMPLATE/);
 await as(other); let foreign=(await db.query('select public.nail_read_workspace() as w')).rows[0].w; assert.equal(foreign.data.intervalMessages.length,0);
 await assert.rejects(apply(command,randomUUID(),foreign.revision),/DELETED_CLIENT/); await as(owner);
 w=await apply({type:'appointment.save',appointment:{...next,time:'08:00'}}); entry=clientLongIntervals(w,today).find(e=>e.client.id===c); assert.equal(intervalReceipt(w,entry),undefined);
 await assert.rejects(apply(command),/MESSAGE_CHANGED/);
 w=await apply({...command,context:intervalContext(w,entry)}); assert.ok(intervalReceipt(w,entry));
 w=await apply({...command,sent:false}); assert.equal(w.intervalMessages.filter(m=>m.clientId===c).length,0);
 w=await apply({type:'appointment.save',appointment:{...next,date:addDays(today,15)}});
 await assert.rejects(apply({...command,context:{...context,nextDate:addDays(today,15),intervalDays:25}}),/MESSAGE_CHANGED/);
 assert.equal(clientLongIntervals(w,today).some(e=>e.client.id===c),false);
});


test('long-interval preference persists per account and changes the server validation without resetting absence settings',async()=>{
 let w=await apply({type:'retention.settings',inactiveAfterDays:28,longIntervalDays:25});
 assert.deepEqual(w.retention,{inactiveAfterDays:28,longIntervalDays:25});
 const today=(await db.query("select to_char((now() at time zone 'America/Sao_Paulo')::date,'YYYY-MM-DD') as day")).rows[0].day;
 const entry=clientLongIntervals(w,today).find(e=>e.client.name==='Cliente de intervalo');
 assert.equal(entry,undefined); // The earlier fixture now has an exact 25-day interval.
 w=await apply({type:'retention.settings',inactiveAfterDays:28,longIntervalDays:24});
 const eligible=clientLongIntervals(w,today).find(e=>e.client.name==='Cliente de intervalo'),context=intervalContext(w,eligible);
 assert.equal(context.intervalDays,25);
 const command={type:'interval.sent',clientId:eligible.client.id,appointmentId:eligible.next.id,context,sent:true};
 w=await apply(command); assert.ok(intervalReceipt(w,eligible));
 w=await apply({type:'retention.settings',inactiveAfterDays:29}); assert.deepEqual(w.retention,{inactiveAfterDays:29,longIntervalDays:24});
 w=await apply({type:'retention.settings',inactiveAfterDays:29,longIntervalDays:25});
 await assert.rejects(apply(command),/MESSAGE_CHANGED/);
 for (const longIntervalDays of [0,366,24.5,null,'25']) await assert.rejects(apply({type:'retention.settings',inactiveAfterDays:29,longIntervalDays}),/INVALID_COMMAND/);
 assert.equal((await db.query('select public.nail_read_workspace() as w')).rows[0].w.data.retention.longIntervalDays,25);
 await as(other);const otherWorkspace=(await db.query('select public.nail_read_workspace() as w')).rows[0].w;
 assert.deepEqual(otherWorkspace.data.retention,{inactiveAfterDays:26,longIntervalDays:25});
 await as(owner);
});

test('completion adds an extra service once, itemizes receipts, recalculates corrections and refunds the entire receipt',async()=>{
 const c=randomUUID();await apply({type:'client.save',client:{id:c,name:'Adicional de teste',phone:'',notes:'',color:'sand'}});
 const a={...base(),id:randomUUID(),clientId:c,date:'2019-02-01',price:10000},deposit={id:randomUUID(),appointmentId:a.id,date:a.date,amount:3000,method:'Pix',kind:'deposit'};
 await apply({type:'appointment.save',appointment:a,payment:deposit});
 const payment={id:randomUUID(),appointmentId:a.id,date:a.date,amount:9000,method:'Pix',kind:'balance'},additional={amount:2000,description:'Reconstrução'};
 await assert.rejects(apply({type:'appointment.complete',id:a.id,additional,payment:{...payment,amount:9001}}),/PAYMENT_EXCEEDS_TOTAL/);
 let w=(await db.query('select public.nail_read_workspace() as w')).rows[0].w.data;assert.equal(w.appointments.find(x=>x.id===a.id).price,10000);
 for(const amount of [-1,1.5,100000001])await assert.rejects(apply({type:'appointment.complete',id:a.id,additional:{...additional,amount}}),/INVALID_ADDITIONAL/);
 const command={type:'appointment.complete',id:a.id,additional,payment},key=randomUUID(),expected=revision;w=await apply(command,key);w=await apply(command,key,expected);
 let saved=w.appointments.find(x=>x.id===a.id);assert.equal(saved.price,12000);assert.equal(saved.additionalPrice,2000);assert.equal(saved.additionalDescription,'Reconstrução');assert.equal(w.payments.filter(p=>p.appointmentId===a.id).reduce((v,p)=>v+p.amount,0),12000);assert.equal(w.payments.find(p=>p.id===payment.id).additionalAmount,2000);
 let context=messageContext(w,saved);assert.equal(context.additionalPrice,2000);w=await apply({type:'message.sent',appointmentId:a.id,kind:'aftercare',context,sent:true});assert.ok(messageReceipt(w,saved,'aftercare'));
 w=await apply({type:'payment.update',payment:{id:payment.id,amount:8000,date:a.date,method:'Pix'}});assert.equal(w.payments.find(p=>p.id===payment.id).additionalAmount,1000);assert.equal(messageReceipt(w,saved,'aftercare'),undefined);
 await assert.rejects(apply({type:'appointment.save',appointment:{...a,price:1000}}),/PRICE_BELOW_PAID|ADDITIONAL_EXCEEDS_TOTAL/);
 w=await apply({type:'appointment.delete',id:a.id,refund:{id:randomUUID(),appointmentId:a.id,date:'2019-02-02',method:'Pix'}});assert.equal(w.refunds.find(r=>r.appointmentId===a.id).amount,11000);assert.equal(w.payments.find(p=>p.id===payment.id).additionalAmount,1000);
 const prepaid={...a,id:randomUUID(),date:'2019-03-01'};await apply({type:'appointment.save',appointment:prepaid,payment:{...deposit,id:randomUUID(),appointmentId:prepaid.id,date:prepaid.date,amount:10000}});
 w=await apply({type:'appointment.complete',id:prepaid.id,additional,payment:{...payment,id:randomUUID(),appointmentId:prepaid.id,date:prepaid.date,amount:2000}});assert.equal(w.appointments.find(x=>x.id===prepaid.id).price,12000);assert.equal(w.payments.filter(p=>p.appointmentId===prepaid.id).reduce((n,p)=>n+(p.additionalAmount??0),0),2000);
 await apply({type:'appointment.status',id:prepaid.id,status:'scheduled'});w=await apply({type:'appointment.complete',id:prepaid.id,additional});assert.equal(w.appointments.find(x=>x.id===prepaid.id).price,12000);
 await apply({type:'appointment.status',id:prepaid.id,status:'scheduled'});await assert.rejects(apply({type:'appointment.complete',id:prepaid.id,additional:{amount:0,description:''}}),/PRICE_BELOW_PAID/);
});

test('aftercare and cancellation receipts enforce status, owner and current context, and newer templates survive legacy saves',async()=>{
 const a={...base(),id:randomUUID(),date:'2019-04-01'};let w=await apply({type:'appointment.save',appointment:a}),saved=w.appointments.find(x=>x.id===a.id),context=messageContext(w,saved);
 await assert.rejects(apply({type:'message.sent',appointmentId:a.id,kind:'aftercare',context,sent:true}),/INACTIVE_APPOINTMENT/);
 w=await apply({type:'appointment.status',id:a.id,status:'cancelled'});saved=w.appointments.find(x=>x.id===a.id);context=messageContext(w,saved);
 w=await apply({type:'message.sent',appointmentId:a.id,kind:'cancellation',context,sent:true});assert.ok(messageReceipt(w,saved,'cancellation'));
 await assert.rejects(apply({type:'message.sent',appointmentId:a.id,kind:'cancellation',context:{...context,client:'Falso'},sent:true}),/MESSAGE_CHANGED/);
 const templates={confirmation:'Oi {cliente}',reminder:'Até {data}',aftercare:'Obrigada! {valor_base} + {adicional}',cancellation:'Cancelado: {data}'};w=await apply({type:'messages.templates',templates});
 w=await apply({type:'messages.templates',templates:{confirmation:'Olá {cliente}',reminder:'Até {data}'}});assert.equal(w.messageTemplates.aftercare,templates.aftercare);assert.equal(w.messageTemplates.cancellation,templates.cancellation);
 await as(other);const foreign=(await db.query('select public.nail_read_workspace() as w')).rows[0].w;await assert.rejects(apply({type:'message.sent',appointmentId:a.id,kind:'cancellation',context,sent:true},randomUUID(),foreign.revision),/INVALID_APPOINTMENT/);await as(owner);
});

test('notification time persists per account and the worker observes the configured local boundary',async()=>{
 let w=await apply({type:'notifications.settings',time:'08:35'});assert.equal(w.notifications.time,'08:35');
 for(const time of ['24:00','7:00','07:60','',null])await assert.rejects(apply({type:'notifications.settings',time}),/INVALID_TIME/);
 const a={...base(),id:randomUUID(),date:'2040-01-02'};await apply({type:'appointment.save',appointment:a});
 await db.query("select public.nail_push_subscription('save',$1::jsonb)",[JSON.stringify({...subscription,endpoint:'https://web.push.apple.com/configured-time'})]);
 await db.exec('reset role; set role nail_push_worker');
 assert.equal((await db.query("select public.nail_claim_push(20,'2040-01-01T11:34:59Z') as jobs")).rows[0].jobs.length,0);
 await db.exec("reset role; update public.nail_push_subscriptions set retry_after=now()-interval '1 minute'; set role nail_push_worker");
 const jobs=(await db.query("select public.nail_claim_push(20,'2040-01-01T11:35:00Z') as jobs")).rows[0].jobs;
 assert.ok(jobs.some(j=>j.items.some(i=>i.appointmentId===a.id)));
 await as(other);assert.equal((await db.query('select public.nail_read_workspace() as w')).rows[0].w.data.notifications.time,'07:00');
 await as(owner);await apply({type:'notifications.settings',time:'07:00'});
});

test('manual personal events are owner-scoped and conflicts require confirmation, including restoration',async()=>{
 const event={id:randomUUID(),title:'Consulta pessoal',start:'2035-01-03T12:00:00-03:00',end:'2035-01-03T13:00:00-03:00',allDay:false};
 let w=await apply({type:'personal.save',event});assert.equal(w.personalEvents.find(e=>e.id===event.id).source,'manual');
 const a={...base(),id:randomUUID(),date:'2035-01-03',time:'12:30',duration:30};
 await assert.rejects(apply({type:'appointment.save',appointment:a}),/PERSONAL_OVERLAP/);
 await apply({type:'appointment.save',appointment:{...a,overlapConfirmed:true}});
 await apply({type:'appointment.status',id:a.id,status:'cancelled'});
 await assert.rejects(apply({type:'appointment.status',id:a.id,status:'scheduled'}),/PERSONAL_OVERLAP/);
 await apply({type:'appointment.status',id:a.id,status:'scheduled',overlapConfirmed:true});
 await apply({type:'appointment.save',appointment:{...a,id:randomUUID(),time:'13:00'}});
 await assert.rejects(apply({type:'personal.save',event:{...event,end:event.start}}),/check constraint/);
 await as(other);let foreign=(await db.query('select public.nail_read_workspace() as w')).rows[0].w;
 assert.equal(foreign.data.personalEvents.length,0);assert.equal((await db.query('select * from public.nail_personal_events')).rows.length,0);
 await assert.rejects(apply({type:'personal.delete',id:event.id},randomUUID(),foreign.revision),/INVALID_PERSONAL_EVENT/);
 assert.equal((await db.query('select public.nail_read_revision() as revision')).rows[0].revision,foreign.revision);
 await assert.rejects(db.query('select * from nail_private.google_connections'),/permission denied/);
 await as(owner);w=await apply({type:'personal.save',event:{...event,title:'Consulta atualizada'}});assert.equal(w.personalEvents.find(e=>e.id===event.id).title,'Consulta atualizada');
 w=await apply({type:'personal.delete',id:event.id});assert.equal(w.personalEvents.some(e=>e.id===event.id),false);
});

test('cancellation releases one known start, preserves other starts and never adds an unknown time',async()=>{
 const a={...base(),id:randomUUID(),date:'2035-02-01',time:'19:00',duration:60};
 await apply({type:'availability.save',days:[{date:a.date,times:['09:00','20:00']}]});await apply({type:'appointment.save',appointment:a});
 let w=await apply({type:'appointment.status',id:a.id,status:'cancelled'});assert.deepEqual(w.availability[a.date],['09:00','19:00','20:00']);
 w=await apply({type:'appointment.status',id:a.id,status:'cancelled'});assert.deepEqual(w.availability[a.date],['09:00','19:00','20:00']);
 const unknown={...a,id:randomUUID(),date:'2035-02-02',time:'00:00',timeUnknown:true};await apply({type:'appointment.save',appointment:unknown});
 w=await apply({type:'appointment.status',id:unknown.id,status:'cancelled'});assert.equal(w.availability[unknown.date],undefined);
});

test('Google snapshots preserve stable identities, remove stale imports, respect leases and cannot alter manual events',async()=>{
 async function google(action,data={}){const result=(await db.query('select public.nail_google($1,$2::jsonb) as r',[action,JSON.stringify(data)])).rows[0].r;if(Number.isSafeInteger(result?.revision))revision=result.revision;return result;}
 async function ready(){await db.exec('reset role');await db.query("update nail_private.google_connections set last_sync=null,sync_until='-infinity' where owner_id=$1",[owner]);await as(owner);return google('claim');}
 const manual={id:randomUUID(),title:'Manual preservado',start:'2036-01-01T09:00:00-03:00',end:'2036-01-01T10:00:00-03:00',allDay:false};await apply({type:'personal.save',event:manual});
 assert.equal((await google('status')).connected,false);
 const cipher='opaque-encrypted-test-credentials';await google('connect',{credentials:cipher});await google('select',{calendars:['personal']});
 await assert.rejects(google('finish',{lease:null,events:[]}),/STALE_GOOGLE_SYNC/);
 let claim=await google('claim');assert.equal(claim.credentials,cipher);assert.equal(await google('claim'),null);
 const event={calendarId:'personal',googleId:'instance-1',calendarName:'Pessoal',title:'Evento do Google',start:manual.start,end:manual.end,allDay:false,url:'https://calendar.google.com/calendar/event?eid=test'};
 let result=await google('finish',{lease:claim.lease,events:[event]});const firstRevision=result.revision;
 let w=(await db.query('select public.nail_read_workspace() as w')).rows[0].w.data,imported=w.personalEvents.find(e=>e.source==='google');
 assert.ok(imported);assert.equal(JSON.stringify(w).includes(cipher),false);
 await assert.rejects(apply({type:'personal.save',event:{...manual,id:imported.id}}),/GOOGLE_EVENT_READONLY/);
 await assert.rejects(apply({type:'personal.delete',id:imported.id}),/INVALID_PERSONAL_EVENT/);
 claim=await ready();result=await google('finish',{lease:claim.lease,events:[event]});assert.equal(result.revision,firstRevision);
 claim=await ready();result=await google('finish',{lease:claim.lease,events:[{...event,title:'Mudou',start:'2036-01-01T10:00:00-03:00',end:'2036-01-01T11:00:00-03:00'}]});assert.equal(result.revision,firstRevision+1);
 w=(await db.query('select public.nail_read_workspace() as w')).rows[0].w.data;assert.equal(w.personalEvents.find(e=>e.source==='google').id,imported.id);
 await as(other);assert.equal(await google('credentials'),null);assert.equal((await google('status')).connected,false);await assert.rejects(db.query('select * from nail_private.google_connections'),/permission denied/);await as(owner);revision=result.revision;
 claim=await ready();await google('select',{calendars:[]});await assert.rejects(google('finish',{lease:claim.lease,events:[event]}),/STALE_GOOGLE_SYNC/);
 w=(await db.query('select public.nail_read_workspace() as w')).rows[0].w.data;assert.ok(w.personalEvents.some(e=>e.id===manual.id));assert.equal(w.personalEvents.some(e=>e.source==='google'),false);
 await google('select',{calendars:['personal']});claim=await ready();await google('finish',{lease:claim.lease,events:[event]});claim=await ready();await google('finish',{lease:claim.lease,events:[]});
 w=(await db.query('select public.nail_read_workspace() as w')).rows[0].w.data;assert.equal(w.personalEvents.some(e=>e.source==='google'),false);assert.ok(w.personalEvents.some(e=>e.id===manual.id));
 await google('disconnect');assert.equal((await google('status')).connected,false);await apply({type:'personal.delete',id:manual.id});
});

test('public branding exposes only the image, requires the studio owner to change it and preserves private data',async()=>{
 const png=Buffer.from('89504e470d0a1a0a00000000','hex').toString('base64');
 await db.exec('reset role');await db.query("update public.nail_accounts set created_at='2000-01-01' where owner_id=$1",[owner]);await as(owner);
 const result=(await db.query('select public.nail_set_brand_logo($1) as revision',[png])).rows[0].revision;revision=Number(result);
 assert.equal(Buffer.from((await db.query('select public.nail_public_logo() as logo')).rows[0].logo,'base64').toString('base64'),png);
 await assert.rejects(db.query('select public.nail_set_brand_logo($1)',[Buffer.from('not a png').toString('base64')]),/check constraint/);
 await assert.rejects(db.query('select public.nail_set_brand_logo($1)',['a'.repeat(700001)]),/INVALID_LOGO/);
 await as(other);await assert.rejects(db.query('select public.nail_set_brand_logo($1)',[png]),/BRANDING_OWNER_REQUIRED/);
 await assert.rejects(db.query('select * from nail_private.branding'),/permission denied/);
 await as(disabled);await assert.rejects(db.query('select public.nail_set_brand_logo($1)',[png]),/ACCOUNT_NOT_ALLOWED/);
 await db.exec('reset role;set role anon');assert.ok((await db.query('select public.nail_public_logo() as logo')).rows[0].logo);
 await assert.rejects(db.query('select public.nail_set_brand_logo(null)'),/permission denied/);
 await assert.rejects(db.query('select public.nail_read_workspace()'),/permission denied/);
 await as(owner);revision=Number((await db.query('select public.nail_set_brand_logo(null) as revision')).rows[0].revision);
 assert.equal((await db.query('select public.nail_public_logo() as logo')).rows[0].logo,null);
});

test('cancellation releases a booked start in both agendas, survives weekly changes and respects explicit removal',async()=>{
 const date=(await db.query("select ((statement_timestamp() at time zone 'America/Sao_Paulo')::date+1)::text as date")).rows[0].date;
 const p=randomUUID(),a={...base(),id:randomUUID(),date,time:'19:00',duration:60,price:10000,procedures:[{id:p,name:'Teste',price:10000,duration:60}]};
 await apply({type:'procedure.save',procedure:{id:p,name:'Teste cancelamento',price:10000,duration:60,active:true,description:''}});
 await apply({type:'availability.save',days:[{date,times:['11:00','15:00','19:00']}]});
 await apply({type:'appointment.save',appointment:a,payment:{id:randomUUID(),appointmentId:a.id,amount:3000,date,method:'Pix',kind:'deposit'}});
 async function published(){await db.exec('reset role;set role anon');const data=(await db.query('select public.nail_public_times() as data')).rows[0].data;await as(owner);return data.availability.find(d=>d.date===date)?.times??[];}
 assert(!(await published()).includes('19:00'));
 await apply({type:'availability.save',days:[{date,times:['11:00','15:00']}]});
 const key=randomUUID(),expected=revision,command={type:'appointment.status',id:a.id,status:'cancelled'};
 let w=await apply(command,key);w=await apply(command,key,expected);
 assert.deepEqual(w.availability[date],['11:00','15:00','19:00']);assert.equal(w.payments.filter(p=>p.appointmentId===a.id).reduce((n,p)=>n+p.amount,0),3000);
 assert(calendarEntries(w,date,[]).some(e=>e.kind==='free'&&e.time==='19:00'));assert((await published()).includes('19:00'));
 for(const times of [['11:00','15:00'],[]]){
  const next=replaceWeeklyAvailability(w,{[date]:times});w=await apply({type:'availability.save',days:[{date,times:next[date]}]});assert(w.availability[date].includes('19:00'));assert((await published()).includes('19:00'));
 }
 w=await apply({type:'availability.save',days:[{date,times:[]}]});
 const next=replaceWeeklyAvailability(w,{[date]:['11:00','15:00']});w=await apply({type:'availability.save',days:[{date,times:next[date]}]});
 assert(!w.availability[date].includes('19:00'));assert(!(await published()).includes('19:00'));
});

test('repair restores only missing future cancelled starts, audits changes and preserves payments',async()=>{
 await db.exec('reset role;begin;drop table nail_private.cancelled_availability_repairs');
 try{
  const dir=new URL('../supabase/migrations/',import.meta.url),file='202611300016_restore_cancelled_availability.sql';
  const owner=randomUUID(),inactive=randomUUID(),client=randomUUID(),otherClient=randomUUID();
  await db.query('insert into auth.users values($1),($2)',[owner,inactive]);await db.query('insert into public.nail_accounts(owner_id,active) values($1,true),($2,false)',[owner,inactive]);
  await db.query("insert into public.nail_clients(owner_id,id,name) values($1,$2,'Teste'),($3,$4,'Inativa')",[owner,client,inactive,otherClient]);
  const day=(await db.query("select ((statement_timestamp() at time zone 'America/Sao_Paulo')::date+2)::text as date")).rows[0].date;
  const past=(await db.query("select ((statement_timestamp() at time zone 'America/Sao_Paulo')::date-1)::text as date")).rows[0].date;
  let paidId;
  for(const [time,status,date,deleted,unknown,disabled] of [['19:00','cancelled',day,false,false,false],['19:00','cancelled',day,false,false,false],['11:00','cancelled',day,false,false,false],['15:00','scheduled',day,false,false,false],['16:00','cancelled',day,true,false,false],['00:00','cancelled',day,false,true,false],['18:00','cancelled',past,false,false,false],['17:00','cancelled',day,false,false,true]]){
   const id=randomUUID();paidId??=id;
   await db.query("insert into public.nail_appointments(owner_id,id,client_id,appointment_date,start_time,duration,procedures,price,status,deleted_at,time_unknown) values($1,$2,$3,$4,$5,30,'[{}]',10000,$6,case when $7 then now() else null end,$8)",[disabled?inactive:owner,id,disabled?otherClient:client,date,time,status,deleted,unknown]);
  }
  await db.query("insert into public.nail_availability values($1,$2,array['11:00','20:00'])",[owner,day]);
  await db.query("insert into public.nail_payments(owner_id,id,appointment_id,amount,payment_date,method,kind) values($1,$2,$3,3000,$4,'Pix','deposit')",[owner,randomUUID(),paidId,day]);
  const before=JSON.stringify((await db.query('select * from public.nail_payments order by id')).rows),appointments=JSON.stringify((await db.query('select * from public.nail_appointments order by id')).rows);
  const sql=await readFile(new URL(file,dir),'utf8');await db.exec(sql.replace(/^begin;\s*/i,'').replace(/commit;\s*$/i,''));
  const rows=(await db.query('select * from public.nail_availability where owner_id=$1',[owner])).rows;assert.equal(rows.length,1);assert.deepEqual(rows[0].times,['11:00','19:00','20:00']);
  const repairs=(await db.query('select owner_id,available_date,start_time from nail_private.cancelled_availability_repairs where owner_id=$1',[owner])).rows;assert.equal(repairs.length,1);assert.equal(repairs[0].owner_id,owner);
  assert.equal((await db.query('select revision from public.nail_accounts where owner_id=$1',[owner])).rows[0].revision,1);assert.equal((await db.query('select revision from public.nail_accounts where owner_id=$1',[inactive])).rows[0].revision,0);
  assert.equal(JSON.stringify((await db.query('select * from public.nail_payments order by id')).rows),before);assert.equal(JSON.stringify((await db.query('select * from public.nail_appointments order by id')).rows),appointments);
  await db.exec('set role anon');await assert.rejects(db.query('select * from nail_private.cancelled_availability_repairs'),/permission denied/);
 }finally{await db.exec('rollback');await as(owner);}
});
