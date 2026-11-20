import { Client } from "pg";
import { readFile, readdir } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";

try { process.loadEnvFile(".env.local"); } catch {}
const action = process.argv[2] ?? "inspect";
if (!process.env.DIRECT_URL) throw new Error("Configure DIRECT_URL em .env.local.");
let address;
try { address = new URL(process.env.DIRECT_URL); }
catch { console.error("DIRECT_URL inválida. Confira a configuração local."); process.exit(1); }
const client = new Client({
  host: address.hostname, port: Number(address.port || 5432), database: address.pathname.slice(1),
  user: decodeURIComponent(address.username), password: decodeURIComponent(address.password),
  ssl: { rejectUnauthorized: true, ca: await readFile(new URL('../supabase/prod-ca-2021.crt', import.meta.url), 'utf8') }, connectionTimeoutMillis: 15_000, statement_timeout: 30_000,
});
try {
  await client.connect();
  if (action === "inspect") {
    const tables = await client.query("select tablename from pg_tables where schemaname = 'public' order by tablename");
    const account = await client.query("select id from auth.users where lower(email) = lower($1)", [process.env.SUPABASE_OWNER_EMAIL]);
    console.log(JSON.stringify({ connected: true, publicTables: tables.rows.map(r => r.tablename), accountExists: account.rowCount > 0 }));
  } else if (action === "migrate") {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(1207112026)");
    await client.query("create schema if not exists nail_private");
    await client.query("revoke all on schema nail_private from public, anon, authenticated");
    await client.query("create table if not exists nail_private.migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())");
    const directory = new URL("../supabase/migrations/", import.meta.url);
    const files = (await readdir(directory)).filter(f => /^\d+_[a-z_]+\.sql$/.test(f)).sort();
    for (const file of files) {
      const migration = file.slice(0,-4);
      const sql = await readFile(new URL(file,directory), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const applied = await client.query("select checksum from nail_private.migrations where name=$1", [migration]);
      if (applied.rowCount) {
        if (applied.rows[0].checksum !== checksum) throw new Error("A migração aplicada tem outro conteúdo. Crie uma nova migração.");
        continue;
      }
      const statements = sql.replace(/^begin;\s*/i, "").replace(/commit;\s*$/i, "");
      await client.query(statements);
      await client.query("insert into nail_private.migrations(name,checksum) values($1,$2)", [migration,checksum]);
      console.log(`Migração aplicada: ${migration}`);
    }
    await client.query("commit");
  } else if (action === "provision") {
    const user = await client.query("select id from auth.users where lower(email) = lower($1) and email_confirmed_at is not null", [process.env.SUPABASE_OWNER_EMAIL]);
    if (user.rowCount !== 1) throw new Error("Crie ou convide a conta autorizada em Supabase > Authentication > Users e confirme o e-mail antes de liberar o acesso.");
    await client.query("insert into public.nail_accounts(owner_id) values($1) on conflict(owner_id) do nothing", [user.rows[0].id]);
    console.log("Conta autorizada vinculada ao studio, sem importar dados de exemplo.");
  } else if (action === "verify") {
    const rows = await client.query("select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'nail_%' order by tablename");
    const protectedTables = rows.rows.length === 13 && rows.rows.every(r => r.rowsecurity);
    if (!protectedTables) throw new Error("As tabelas não passaram na verificação de RLS.");
    const account = await client.query("select a.owner_id from public.nail_accounts a join auth.users u on u.id=a.owner_id where lower(u.email)=lower($1) and a.active", [process.env.SUPABASE_OWNER_EMAIL]);
    if (account.rowCount !== 1) throw new Error("A conta autorizada não foi vinculada.");
    await client.query("begin");
    await client.query("select set_config('request.jwt.claim.sub',$1,true)", [account.rows[0].owner_id]);
    await client.query("set local role authenticated");
    const current = (await client.query("select public.nail_read_workspace() as workspace")).rows[0].workspace;
    const before = current.revision;
    const expenseId = randomUUID(), receipt = randomUUID();
    const command = { type: "expense.add", expense: { id: expenseId, description: "Verificação transacional (revertida)", amount: 2550, date: "2026-11-11", category: "Insumos", method: "Pix" } };
    const saved = (await client.query("select public.nail_apply_command($1,$2,$3::jsonb) as workspace", [receipt, before, JSON.stringify(command)])).rows[0].workspace;
    const repeated = (await client.query("select public.nail_apply_command($1,$2,$3::jsonb) as workspace", [receipt, before, JSON.stringify(command)])).rows[0].workspace;
    if (saved.revision !== before + 1 || repeated.data.expenses.filter(e => e.id === expenseId).length !== 1) throw new Error("Falha no controle de versão ou repetição.");
    let checkRevision = saved.revision;
    const perform = async command => {
      const result = (await client.query("select public.nail_apply_command($1,$2,$3::jsonb) as workspace", [randomUUID(), checkRevision, JSON.stringify(command)])).rows[0].workspace;
      checkRevision = result.revision; return result.data;
    };
    const checkClient = randomUUID(), checkProcedure = randomUUID(), checkAppointment = randomUUID();
    await perform({ type: "client.save", client: { id: checkClient, name: "Verificação temporária (revertida)", phone: "", notes: "", color: "sand" } });
    await perform({ type: "procedure.save", procedure: { id: checkProcedure, name: "Verificação temporária", description: "", price: 10000, duration: 60, active: true } });
    await perform({ type: "appointment.save", appointment: { id: checkAppointment, clientId: checkClient, date: "2020-01-02", time: "03:00", duration: 60, price: 10000, notes: "", status: "scheduled", procedures: [{ id: checkProcedure, name: "Verificação temporária", price: 10000, duration: 60 }] }, payment: { id: randomUUID(), appointmentId: checkAppointment, amount: 3000, date: "2020-01-02", method: "Pix", kind: "deposit" } });
    const completed = await perform({ type: "appointment.complete", id: checkAppointment, additional: { amount: 2000, description: "Verificação temporária" }, payment: { id: randomUUID(), appointmentId: checkAppointment, amount: 2000, date: "2020-01-02", method: "Pix", kind: "balance" } });
    if (completed.appointments.find(a => a.id === checkAppointment)?.status !== "completed") throw new Error("A conclusão temporária falhou.");
    const completedAppointment = completed.appointments.find(a => a.id === checkAppointment);
    if (completedAppointment.price !== 12000 || completedAppointment.additionalPrice !== 2000) throw new Error("O adicional temporário não foi incluído no total.");
    const aftercareContext = { client: "Verificação temporária (revertida)", phone: "", date: "2020-01-02", time: "03:00", procedures: completedAppointment.procedures.map(p => p.name), price: 12000, paid: 5000, deposit: 3000, address: completed.business.address ?? "", business: completed.business.name, additionalPrice: 2000 };
    const aftercare = await perform({ type: "message.sent", appointmentId: checkAppointment, kind: "aftercare", context: aftercareContext, sent: true });
    if (!aftercare.messages.some(m => m.appointmentId === checkAppointment && m.kind === "aftercare")) throw new Error("A marcação temporária do pós-atendimento falhou.");
    const deleted = await perform({ type: "appointment.delete", id: checkAppointment, refund: { id: randomUUID(), appointmentId: checkAppointment, date: "2020-01-03", method: "Pix" } });
    if (deleted.appointments.some(a => a.id === checkAppointment) || deleted.refunds.find(r => r.appointmentId === checkAppointment)?.amount !== 5000) throw new Error("A devolução temporária não conferiu.");
    const personalId=randomUUID();
    const withPersonal=await perform({type:"personal.save",event:{id:personalId,title:"Verificação pessoal (revertida)",start:"2020-01-02T12:00:00-03:00",end:"2020-01-02T13:00:00-03:00",allDay:false}});
    if(!withPersonal.personalEvents.some(e=>e.id===personalId&&e.source==="manual"))throw new Error("O compromisso pessoal temporário falhou.");
    const withTime=await perform({type:"notifications.settings",time:"08:35"});
    if(withTime.notifications.time!=="08:35"||(await client.query("select public.nail_read_revision() as r")).rows[0].r!=checkRevision)throw new Error("A configuração temporária ou a revisão não conferiu.");
    await perform({type:"personal.delete",id:personalId});
    await perform({ type: "client.delete", id: checkClient, appointmentIds: [], refunds: [] });
    const logo=await readFile(new URL('../public/brand/logo.png',import.meta.url));
    checkRevision=Number((await client.query('select public.nail_set_brand_logo($1) as revision',[logo.toString('base64')])).rows[0].revision);
    await client.query('set local role anon');
    const publicLogo=(await client.query('select public.nail_public_logo() as logo')).rows[0].logo;
    if(!publicLogo||!Buffer.from(publicLogo,'base64').equals(logo))throw new Error('A verificação temporária do logo falhou.');
    await client.query('set local role authenticated');
    await client.query("savepoint foreign_account");
    await client.query("select set_config('request.jwt.claim.sub',$1,true)", [randomUUID()]);
    let denied = false;
    try { await client.query("select public.nail_read_workspace()"); } catch (e) { denied = e.code === "42501"; }
    await client.query("rollback to savepoint foreign_account");
    if (!denied) throw new Error("Uma conta não autorizada conseguiu acessar o studio.");
    await client.query("rollback");
    console.log(JSON.stringify({ protectedTables: 13, ownerAccess: true, otherAccountsDenied: true, idempotency: true, temporaryWriteRolledBack: true, completionAndRefundRolledBack: true, additionalAndAftercareRolledBack: true, personalAndNotificationRolledBack:true, brandUploadRolledBack:true }));
  } else throw new Error("Ação desconhecida.");
} catch (error) {
  try { await client.query("rollback"); } catch {}
  // Do not print connection strings, query parameters, or nested connection errors.
  console.error(error.code ? `Falha de conexão/operação (${error.code}). Nenhuma credencial foi exibida.` : error.message);
  process.exitCode = 1;
} finally { await client.end(); }
