import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),owner=randomUUID(),other=randomUUID(),client=randomUUID(),short=randomUUID(),long=randomUUID();
let day,last,past,beyond;
const result=async()=>{await db.exec('set role anon');try{return (await db.query('select public.nail_public_times() as data')).rows[0].data;}finally{await db.exec('reset role');}};
const slots=(data,date=day)=>data.availability.find(d=>d.date===date)?.times??[];
before(async()=>{
 await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema public,auth to anon,authenticated;");
 const dir=new URL('../supabase/migrations/',import.meta.url);for(const file of (await readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await db.exec(await readFile(new URL(file,dir),'utf8'));
 const dates=(await db.query("select ((statement_timestamp() at time zone 'America/Sao_Paulo')::date+1)::text as day,((statement_timestamp() at time zone 'America/Sao_Paulo')::date+30)::text as last,((statement_timestamp() at time zone 'America/Sao_Paulo')::date-1)::text as past,((statement_timestamp() at time zone 'America/Sao_Paulo')::date+31)::text as beyond")).rows[0];({day,last,past,beyond}=dates);
 await db.query('insert into auth.users values($1),($2)',[owner,other]);
 await db.query("insert into public.nail_accounts(owner_id,business_name,professional,phone,created_at) values($1,'Studio','Letícia','11999999999','2000-01-01'),($2,'Other','Private','11888888888','2001-01-01')",[owner,other]);
 await db.query("insert into public.nail_clients(owner_id,id,name,notes) values($1,$2,'PRIVATE CLIENT','PRIVATE NOTE')",[owner,client]);
 await db.query("insert into public.nail_procedures(owner_id,id,name,price,duration) values($1,$2,'Short',7000,90),($1,$3,'Long',14000,180)",[owner,short,long]);
 for(const date of [day,last,past,beyond])await db.query("insert into public.nail_availability values($1,$2,array['09:00','10:30','12:30','13:00','15:00','21:00','22:30'])",[owner,date]);
 await db.query("insert into public.nail_appointments(owner_id,id,client_id,appointment_date,start_time,duration,procedures,price,notes) values($1,$2,$3,$4,'11:00',90,'[{}]',14000,'PRIVATE APPOINTMENT')",[owner,randomUUID(),client,day]);
 await db.query("insert into public.nail_personal_events(owner_id,id,title,start_at,end_at,source) values($1,$2,'PRIVATE PERSONAL',($3::date+time '14:00') at time zone 'America/Sao_Paulo',($3::date+time '15:00') at time zone 'America/Sao_Paulo','manual')",[owner,randomUUID(),day]);
});
after(()=>db.close());
test('anonymous projection exposes only public business and free starts, without procedures or prices',async()=>{
 const data=await result();assert.deepEqual(Object.keys(data).sort(),['availability','business','maxDate','timeZone','today']);
 assert.deepEqual(Object.keys(data.business).sort(),['name','phone','professional']);
 assert(!('procedures' in data));assert.equal(data.timeZone,'America/Sao_Paulo');
 assert(!JSON.stringify(data).includes('PRIVATE'));assert(!JSON.stringify(data).includes(owner));assert(!JSON.stringify(data).includes(other));
 await db.exec('set role anon');await assert.rejects(db.query('select * from public.nail_clients'),/permission denied/);await assert.rejects(db.query('select public.nail_read_workspace()'),/permission denied/);await assert.rejects(db.query('select public.nail_public_booking()'),/permission denied/);await db.exec('reset role');
});
test('free starts are independent of procedure duration and occupied or personal starts are excluded',async()=>{
 const data=await result();assert.deepEqual(slots(data),['09:00','10:30','12:30','13:00','15:00','21:00','22:30']);await db.query("update public.nail_availability set times=array['11:00','11:30','12:30','14:00','14:30','15:00'] where owner_id=$1 and available_date=$2",[owner,day]);assert.deepEqual(slots(await result()),['12:30','15:00']);
});
test('dates are limited by the database to today through day 30, excluding elapsed starts',async()=>{
 const data=await result();assert(slots(data,last).includes('09:00'));assert.deepEqual(slots(data,past),[]);assert.deepEqual(slots(data,beyond),[]);
 await db.query('insert into public.nail_availability values($1,$2,array[\'00:00\'])',[owner,data.today]);assert.deepEqual(slots(await result(),data.today),[]);
});
test('cancellation, soft deletion and personal commitments sync immediately without making reservations',async()=>{
 const count=Number((await db.query('select count(*) as n from public.nail_appointments')).rows[0].n);
 await result();await result();assert.equal(Number((await db.query('select count(*) as n from public.nail_appointments')).rows[0].n),count);
 await db.query("update public.nail_appointments set status='cancelled' where owner_id=$1",[owner]);assert(slots(await result()).includes('11:00'));
 await db.query("update public.nail_appointments set status='scheduled',deleted_at=now() where owner_id=$1",[owner]);assert(slots(await result()).includes('11:00'));
 await db.query('delete from public.nail_personal_events where owner_id=$1',[owner]);assert(slots(await result()).includes('14:00'));
});
test('unknown times block the day; free starts remain available with no active procedures',async()=>{
 await db.query("update public.nail_appointments set deleted_at=null,time_unknown=true,start_time='00:00' where owner_id=$1",[owner]);assert.deepEqual(slots(await result()),[]);
 await db.query('update public.nail_appointments set deleted_at=now() where owner_id=$1',[owner]);await db.query('update public.nail_procedures set active=false where owner_id=$1',[owner]);assert(slots(await result()).length>0);
 await db.query('update public.nail_accounts set active=false where owner_id=$1',[owner]);assert.equal(await result(),null);
});
