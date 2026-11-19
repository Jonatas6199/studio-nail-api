import {Client} from 'pg';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
try{process.loadEnvFile('.env.local');}catch{}
const mode=process.argv[2]??'plan';
if(!['plan','apply'].includes(mode)||!process.env.DIRECT_URL||!process.env.SUPABASE_OWNER_EMAIL)throw new Error('Configure o banco e a conta autorizada. Use plan ou apply.');
const url=new URL(process.env.DIRECT_URL),client=new Client({host:url.hostname,port:Number(url.port||5432),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),database:url.pathname.slice(1),ssl:{rejectUnauthorized:true,ca:await readFile(new URL('../supabase/prod-ca-2021.crt',import.meta.url),'utf8')},connectionTimeoutMillis:15000,statement_timeout:30000});
try{
 await client.connect();await client.query('begin');
 const owner=(await client.query('select a.owner_id from public.nail_accounts a join auth.users u on u.id=a.owner_id where a.active and lower(u.email)=lower($1) for update of a',[process.env.SUPABASE_OWNER_EMAIL])).rows;
 if(owner.length!==1)throw new Error('Conta autorizada não encontrada.');
 const ownerId=owner[0].owner_id;
 const rows=(await client.query("select p.id,p.payment_date::text as old_date,a.appointment_date::text as new_date,p.amount,r.refund_date::text as refund_date from public.nail_payments p join public.nail_appointments a on a.owner_id=p.owner_id and a.id=p.appointment_id left join public.nail_refunds r on r.owner_id=p.owner_id and r.appointment_id=p.appointment_id where p.owner_id=$1 and p.kind='deposit' and p.amount>0 and p.payment_date<>a.appointment_date order by p.id",[ownerId])).rows;
 const months=new Map();for(const row of rows){for(const [month,amount] of [[row.old_date.slice(0,7),-row.amount],[row.new_date.slice(0,7),row.amount]])months.set(month,(months.get(month)??0)+amount);}
 const afterRefund=rows.filter(row=>row.refund_date&&row.new_date>row.refund_date).length;
 const summary={mode,changedSignals:rows.length,signalsAfterRefund:afterRefund,monthlyChanges:[...months].filter(([,cents])=>cents!==0).sort(([a],[b])=>a.localeCompare(b)).map(([month,amountCents])=>({month,amountCents}))};
 if(mode==='apply'){
  if(afterRefund&&!process.argv.includes('--include-refunded'))throw new Error('Existem sinais devolvidos cujo atendimento é posterior à devolução. Confira o plano antes de incluir esses registros.');
  const batch=randomUUID();
  for(const row of rows){await client.query('insert into nail_private.deposit_date_adjustments(batch,owner_id,payment_id,old_date,new_date) values($1,$2,$3,$4,$5)',[batch,ownerId,row.id,row.old_date,row.new_date]);await client.query('update public.nail_payments set payment_date=$3::date where owner_id=$1 and id=$2',[ownerId,row.id,row.new_date]);}
  if(rows.length)await client.query('update public.nail_accounts set revision=revision+1 where owner_id=$1',[ownerId]);
  await client.query('commit');console.log(JSON.stringify({...summary,originalDatesPreserved:true}));
 }else{await client.query('rollback');console.log(JSON.stringify(summary));}
}catch(error){try{await client.query('rollback');}catch{}console.error(error.code?`Não foi possível conferir as datas (${error.code}).`:error.message);process.exitCode=1;}finally{await client.end();}
