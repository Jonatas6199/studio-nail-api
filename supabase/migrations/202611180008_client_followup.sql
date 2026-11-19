begin;
alter table public.nail_clients add column deleted_at timestamptz;
alter table public.nail_appointments add column deleted_at timestamptz;
alter table public.nail_accounts add column inactive_after_days integer not null default 26 check(inactive_after_days between 1 and 365);
alter table public.nail_messages drop constraint nail_messages_kind_check;
alter table public.nail_messages add constraint nail_messages_kind_check check(kind in ('confirmation','reminder','return'));
create table public.nail_refunds (
  owner_id uuid not null references public.nail_accounts(owner_id), id uuid not null,
  appointment_id uuid not null, amount integer not null check(amount between 1 and 100000000),
  refund_date date not null, method text not null check(method in ('Pix','Dinheiro','Cartão de crédito','Cartão de débito','Transferência','Outro','Não informado')),
  created_at timestamptz not null default now(),primary key(owner_id,id),unique(owner_id,appointment_id),
  foreign key(owner_id,appointment_id) references public.nail_appointments(owner_id,id)
);
alter table public.nail_refunds enable row level security;
create policy nail_refunds_read on public.nail_refunds for select to authenticated using(owner_id=(select auth.uid()) and exists(select 1 from public.nail_accounts where owner_id=(select auth.uid()) and active));
revoke all on public.nail_refunds from public,anon,authenticated;
grant select on public.nail_refunds to authenticated;

create function public.nail_future_appointments(p_owner uuid,p_client uuid) returns setof public.nail_appointments language sql stable set search_path='' as $$
  select a.* from public.nail_appointments a where a.owner_id=p_owner and a.client_id=p_client and a.deleted_at is null and a.status='scheduled'
  and (a.appointment_date>(now() at time zone 'America/Sao_Paulo')::date or a.appointment_date=(now() at time zone 'America/Sao_Paulo')::date and (a.time_unknown or a.start_time>=date_trunc('minute',now() at time zone 'America/Sao_Paulo')::time)) order by a.appointment_date,a.start_time,a.id
$$;
create function public.nail_return_context(p_owner uuid,p_id uuid) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('client',c.name,'phone',c.phone,'date',a.appointment_date,'procedures',(select jsonb_agg(p->'name') from jsonb_array_elements(a.procedures) p),'business',b.business_name)
  from public.nail_appointments a join public.nail_clients c on c.owner_id=a.owner_id and c.id=a.client_id join public.nail_accounts b on b.owner_id=a.owner_id where a.owner_id=p_owner and a.id=p_id and a.deleted_at is null and c.deleted_at is null
$$;
create function public.nail_delete_appointment(p_owner uuid,p_id uuid,p_refund jsonb) returns void language plpgsql set search_path='' as $$
declare v_paid bigint; v_last date; v_local date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
  if not exists(select 1 from public.nail_appointments where owner_id=p_owner and id=p_id and deleted_at is null) then raise exception 'DELETED_APPOINTMENT'; end if;
  select coalesce(sum(amount),0),max(payment_date) filter(where amount>0) into v_paid,v_last from public.nail_payments where owner_id=p_owner and appointment_id=p_id;
  if v_paid>0 then
    if jsonb_typeof(p_refund) is distinct from 'object' or p_refund-'id'-'appointmentId'-'date'-'method'<>'{}'::jsonb or p_refund->>'appointmentId' is distinct from p_id::text or p_refund->>'id' is null or p_refund->>'date' is null or p_refund->>'method' is null then raise exception using errcode='22023',message='REFUND_REQUIRED'; end if;
    if (p_refund->>'date')::date<v_last or (p_refund->>'date')::date>v_local then raise exception using errcode='22023',message='INVALID_REFUND_DATE'; end if;
    insert into public.nail_refunds(owner_id,id,appointment_id,amount,refund_date,method) values(p_owner,(p_refund->>'id')::uuid,p_id,v_paid,(p_refund->>'date')::date,p_refund->>'method');
  elsif p_refund is not null and p_refund<>'null'::jsonb then raise exception using errcode='22023',message='INVALID_REFUND'; end if;
  update public.nail_appointments set deleted_at=now(),updated_at=now() where owner_id=p_owner and id=p_id;
end $$;
revoke all on function public.nail_future_appointments(uuid,uuid),public.nail_return_context(uuid,uuid),public.nail_delete_appointment(uuid,uuid,jsonb) from public,anon,authenticated;

create or replace function public.nail_read_workspace() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := auth.uid(); v_account public.nail_accounts%rowtype;
begin
  select * into v_account from public.nail_accounts where owner_id = v_owner and active for share;
  if v_owner is null or v_account.owner_id is null then raise exception using errcode = '42501', message = 'ACCOUNT_NOT_ALLOWED'; end if;
  return jsonb_build_object('revision', v_account.revision, 'data', jsonb_build_object(
    'version', 1,
    'retention', jsonb_build_object('inactiveAfterDays',v_account.inactive_after_days),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'appointmentId',r.appointment_id,'clientName',c.name,'amount',r.amount,'date',r.refund_date,'method',r.method) order by r.refund_date,r.id) from public.nail_refunds r join public.nail_appointments a on a.owner_id=r.owner_id and a.id=r.appointment_id join public.nail_clients c on c.owner_id=a.owner_id and c.id=a.client_id where r.owner_id=v_owner),'[]'::jsonb),
    'returnMessages', coalesce((select jsonb_agg(jsonb_build_object('clientId',a.client_id,'appointmentId',m.appointment_id,'context',m.context,'sentAt',m.sent_at)) from public.nail_messages m join public.nail_appointments a on a.owner_id=m.owner_id and a.id=m.appointment_id join public.nail_clients c on c.owner_id=a.owner_id and c.id=a.client_id where m.owner_id=v_owner and m.kind='return' and a.deleted_at is null and c.deleted_at is null),'[]'::jsonb),
    'messageTemplates', v_account.message_templates,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('appointmentId', m.appointment_id, 'kind', m.kind, 'context', m.context, 'sentAt', m.sent_at)) from public.nail_messages m where m.owner_id = v_owner and m.kind in ('confirmation','reminder') and exists(select 1 from public.nail_appointments a where a.owner_id=m.owner_id and a.id=m.appointment_id and a.deleted_at is null)), '[]'::jsonb),
    'business', jsonb_build_object('name', v_account.business_name, 'professional', v_account.professional, 'phone', v_account.phone, 'address', v_account.address),
    'clients', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'notes', c.notes, 'color', c.color) || case when c.deleted_at is not null then jsonb_build_object('deletedAt',c.deleted_at) else '{}'::jsonb end order by c.name) from public.nail_clients c where owner_id = v_owner), '[]'::jsonb),
    'procedures', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'description', p.description, 'price', p.price, 'duration', p.duration, 'active', p.active) order by p.created_at, p.id) from public.nail_procedures p where owner_id = v_owner), '[]'::jsonb),
    'appointments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'clientId', a.client_id, 'date', a.appointment_date, 'time', to_char(a.start_time, 'HH24:MI'), 'duration', a.duration, 'procedures', a.procedures, 'price', a.price, 'notes', a.notes, 'status', a.status, 'overlapConfirmed', a.overlap_confirmed) || case when a.price_pending then jsonb_build_object('pricePending',true) else '{}'::jsonb end || case when a.time_unknown then jsonb_build_object('timeUnknown',true) else '{}'::jsonb end order by a.appointment_date, a.start_time, a.id) from public.nail_appointments a where owner_id = v_owner and a.deleted_at is null), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'appointmentId', p.appointment_id, 'amount', p.amount, 'date', p.payment_date, 'method', p.method, 'kind', p.kind,'clientName',c.name,'appointmentDate',a.appointment_date,'deletedAppointment',a.deleted_at is not null) order by p.created_at, p.id) from public.nail_payments p join public.nail_appointments a on a.owner_id=p.owner_id and a.id=p.appointment_id join public.nail_clients c on c.owner_id=a.owner_id and c.id=a.client_id where p.owner_id = v_owner), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'description', e.description, 'amount', e.amount, 'date', e.expense_date, 'category', e.category, 'method', e.method) order by e.expense_date, e.id) from public.nail_expenses e where owner_id = v_owner), '[]'::jsonb),
    'availability', coalesce((select jsonb_object_agg(a.available_date::text, to_jsonb(a.times)) from public.nail_availability a where owner_id = v_owner), '{}'::jsonb)
  ));
end $$;

create or replace function public.nail_apply_command(p_request_id uuid, p_revision bigint, p_command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid(); v_revision bigint; v_previous jsonb; v_type text := p_command->>'type';
  v_before jsonb := '{}'::jsonb; v_data jsonb; v_client jsonb; v_payment jsonb; v_item jsonb; v_snapshot jsonb; v_snapshots jsonb := '[]'::jsonb;
  v_id uuid; v_date date; v_time time; v_duration integer; v_price integer; v_status text;
  v_price_pending boolean; v_time_unknown boolean; v_paid bigint; v_amount integer; v_confirm boolean; v_has_overlap boolean; v_times text[];
  v_ids uuid[]; v_actual uuid[]; v_key text; v_allowed text[]; v_refund jsonb;
  v_old public.nail_appointments%rowtype; v_procedure public.nail_procedures%rowtype;
begin
  if v_owner is null then raise exception using errcode = '42501', message = 'ACCOUNT_NOT_ALLOWED'; end if;
  -- Serialize writes for this owner so totals and overlap checks are transactional.
  select revision into v_revision from public.nail_accounts where owner_id = v_owner and active for update;
  if not found then raise exception using errcode = '42501', message = 'ACCOUNT_NOT_ALLOWED'; end if;
  if p_request_id is null or p_command is null or p_revision is null then raise exception using errcode = '22023', message = 'INVALID_COMMAND'; end if;
  select command into v_previous from public.nail_requests where owner_id = v_owner and request_id = p_request_id;
  if found then
    if v_previous <> p_command then raise exception 'REQUEST_REUSED'; end if;
    return public.nail_read_workspace();
  end if;
  if v_revision <> p_revision then raise exception 'STALE_REVISION'; end if;

  if v_type = 'client.save' then
    v_client := p_command->'client';
    if exists(select 1 from public.nail_clients where owner_id=v_owner and id=(v_client->>'id')::uuid and deleted_at is not null) then raise exception 'DELETED_CLIENT'; end if;
    insert into public.nail_clients(owner_id, id, name, phone, notes, color)
      values(v_owner, (v_client->>'id')::uuid, trim(v_client->>'name'), v_client->>'phone', v_client->>'notes', v_client->>'color')
      on conflict (owner_id, id) do update set name = excluded.name, phone = excluded.phone, notes = excluded.notes, color = excluded.color;
  elsif v_type = 'procedure.save' then
    v_data := p_command->'procedure';
    insert into public.nail_procedures(owner_id, id, name, description, price, duration, active)
      values(v_owner, (v_data->>'id')::uuid, trim(v_data->>'name'), v_data->>'description', (v_data->>'price')::integer, (v_data->>'duration')::integer, (v_data->>'active')::boolean)
      on conflict (owner_id, id) do update set name = excluded.name, description = excluded.description, price = excluded.price, duration = excluded.duration, active = excluded.active;
  elsif v_type = 'appointment.save' then
    v_data := p_command->'appointment'; v_id := (v_data->>'id')::uuid;
    v_date := (v_data->>'date')::date; v_time := (v_data->>'time')::time;
    v_duration := (v_data->>'duration')::integer; v_price := (v_data->>'price')::integer;
    v_price_pending:=coalesce((v_data->>'pricePending')::boolean,false); v_time_unknown:=coalesce((v_data->>'timeUnknown')::boolean,false);
    v_confirm := coalesce((v_data->>'overlapConfirmed')::boolean, false);
    select * into v_old from public.nail_appointments where owner_id = v_owner and id = v_id;
    if v_old.deleted_at is not null then raise exception 'DELETED_APPOINTMENT'; end if;
    v_status := coalesce(v_old.status, 'scheduled');
    if exists(select 1 from public.nail_clients where owner_id=v_owner and id=(v_data->>'clientId')::uuid and deleted_at is not null) and (v_old.id is null or v_old.client_id<>(v_data->>'clientId')::uuid) then raise exception 'DELETED_CLIENT'; end if;
    select coalesce(sum(amount), 0) into v_paid from public.nail_payments where owner_id = v_owner and appointment_id = v_id;
    if v_price < v_paid then raise exception 'PRICE_BELOW_PAID'; end if;
    if jsonb_typeof(v_data->'procedures') <> 'array' or jsonb_array_length(v_data->'procedures') not between 1 and 20 then raise exception using errcode = '22023', message = 'INVALID_PROCEDURES'; end if;
    for v_item in select value from jsonb_array_elements(v_data->'procedures') loop
      if exists(select 1 from jsonb_array_elements(v_snapshots) s where s->>'id' = v_item->>'id') then raise exception using errcode = '22023', message = 'DUPLICATE_PROCEDURE'; end if;
      v_snapshot := null;
      if v_old.id is not null then select value into v_snapshot from jsonb_array_elements(v_old.procedures) where value->>'id' = v_item->>'id'; end if;
      if v_snapshot is null then
        select * into v_procedure from public.nail_procedures where owner_id = v_owner and id = (v_item->>'id')::uuid and active;
        if not found then raise exception 'PROCEDURE_UNAVAILABLE'; end if;
        v_snapshot := jsonb_build_object('id', v_procedure.id, 'name', v_procedure.name, 'price', v_procedure.price, 'duration', v_procedure.duration);
      end if;
      v_snapshots := v_snapshots || jsonb_build_array(v_snapshot);
    end loop;
    if v_status in ('scheduled', 'completed') and not v_time_unknown then
      select exists(select 1 from public.nail_appointments a where a.owner_id = v_owner and a.deleted_at is null and a.id <> v_id and not a.time_unknown and a.appointment_date = v_date and a.status in ('scheduled','completed')
        and extract(epoch from a.start_time)/60 < extract(epoch from v_time)/60 + v_duration
        and extract(epoch from a.start_time)/60 + a.duration > extract(epoch from v_time)/60) into v_has_overlap;
      if v_has_overlap and not v_confirm then raise exception 'OVERLAP'; end if;
    end if;
    v_client := p_command->'client';
    if v_client is not null and v_client <> 'null'::jsonb then
      if v_client->>'id' <> v_data->>'clientId' then raise exception using errcode = '22023', message = 'INVALID_CLIENT'; end if;
      insert into public.nail_clients(owner_id, id, name, phone, notes, color)
        values(v_owner, (v_client->>'id')::uuid, trim(v_client->>'name'), v_client->>'phone', v_client->>'notes', v_client->>'color');
    end if;
    insert into public.nail_appointments(owner_id, id, client_id, appointment_date, start_time, duration, procedures, price, notes, status, overlap_confirmed, price_pending, time_unknown)
      values(v_owner, v_id, (v_data->>'clientId')::uuid, v_date, v_time, v_duration, v_snapshots, v_price, v_data->>'notes', v_status, v_confirm, v_price_pending, v_time_unknown)
      on conflict (owner_id, id) do update set client_id = excluded.client_id, appointment_date = excluded.appointment_date, start_time = excluded.start_time, duration = excluded.duration, procedures = excluded.procedures, price = excluded.price, notes = excluded.notes, overlap_confirmed = excluded.overlap_confirmed, price_pending=excluded.price_pending, time_unknown=excluded.time_unknown, updated_at = now();
    v_payment := p_command->'payment';
    if v_payment is not null and v_payment <> 'null'::jsonb then
      if v_old.id is not null or v_payment->>'appointmentId' <> v_id::text then raise exception using errcode = '22023', message = 'INVALID_PAYMENT'; end if;
      v_amount := (v_payment->>'amount')::integer;
      if v_paid + v_amount > v_price then raise exception 'PAYMENT_EXCEEDS_TOTAL'; end if;
      insert into public.nail_payments(owner_id, id, appointment_id, amount, payment_date, method, kind)
        values(v_owner, (v_payment->>'id')::uuid, v_id, v_amount, (v_payment->>'date')::date, v_payment->>'method', case when v_amount < v_price then 'deposit' else 'balance' end);
    end if;
  elsif v_type in ('appointment.status','appointment.complete') then
    v_id := (p_command->>'id')::uuid; v_status := case when v_type='appointment.complete' then 'completed' else p_command->>'status' end;
    select * into v_old from public.nail_appointments where owner_id = v_owner and id = v_id;
    if not found then raise exception using errcode = '22023', message = 'INVALID_APPOINTMENT'; end if;
    if v_old.deleted_at is not null then raise exception 'DELETED_APPOINTMENT'; end if;
    v_confirm := coalesce((p_command->>'overlapConfirmed')::boolean, false);
    if v_status in ('scheduled','completed') and v_old.status in ('cancelled','absent') and not v_old.time_unknown then
      select exists(select 1 from public.nail_appointments a where a.owner_id = v_owner and a.deleted_at is null and a.id <> v_id and not a.time_unknown and a.appointment_date = v_old.appointment_date and a.status in ('scheduled','completed')
        and extract(epoch from a.start_time)/60 < extract(epoch from v_old.start_time)/60 + v_old.duration
        and extract(epoch from a.start_time)/60 + a.duration > extract(epoch from v_old.start_time)/60) into v_has_overlap;
      if v_has_overlap and not v_confirm then raise exception 'OVERLAP'; end if;
    end if;
    if v_type='appointment.complete' then
      if v_old.status='completed' then raise exception 'ALREADY_COMPLETED'; end if;
      v_payment:=p_command->'payment';
      if v_payment is not null and v_payment<>'null'::jsonb then
        if v_old.price_pending or v_payment->>'appointmentId'<>v_id::text then raise exception using errcode='22023',message='INVALID_PAYMENT'; end if;
        select coalesce(sum(amount),0) into v_paid from public.nail_payments where owner_id=v_owner and appointment_id=v_id;
        v_amount:=(v_payment->>'amount')::integer;
        if v_amount<=0 then raise exception using errcode='22023',message='INVALID_PAYMENT'; end if;
        if v_paid+v_amount>v_old.price then raise exception 'PAYMENT_EXCEEDS_TOTAL'; end if;
        insert into public.nail_payments(owner_id,id,appointment_id,amount,payment_date,method,kind) values(v_owner,(v_payment->>'id')::uuid,v_id,v_amount,(v_payment->>'date')::date,v_payment->>'method',case when v_paid=0 and v_amount<v_old.price then 'deposit' else 'balance' end);
      end if;
    end if;
    update public.nail_appointments set status = v_status, overlap_confirmed = case when v_confirm then true else overlap_confirmed end, updated_at = now() where owner_id = v_owner and id = v_id;
  elsif v_type = 'payment.update' then
    v_data := p_command->'payment';
    select jsonb_build_object('id',id,'appointmentId',appointment_id,'amount',amount,'date',payment_date,'method',method,'kind',kind),appointment_id into v_before,v_id
      from public.nail_payments where owner_id=v_owner and id=(v_data->>'id')::uuid;
    if not found then raise exception using errcode='22023',message='INVALID_PAYMENT'; end if;
    select * into v_old from public.nail_appointments where owner_id=v_owner and id=v_id;
    if v_old.deleted_at is not null then raise exception 'DELETED_APPOINTMENT'; end if;
    select coalesce(sum(amount),0) into v_paid from public.nail_payments where owner_id=v_owner and appointment_id=v_id and id<>(v_data->>'id')::uuid;
    v_amount := (v_data->>'amount')::integer;
    if v_paid+v_amount>v_old.price then raise exception 'PAYMENT_EXCEEDS_TOTAL'; end if;
    update public.nail_payments set amount=v_amount,payment_date=(v_data->>'date')::date,method=v_data->>'method' where owner_id=v_owner and id=(v_data->>'id')::uuid;
  elsif v_type = 'payment.add' then
    v_payment := p_command->'payment'; v_id := (v_payment->>'appointmentId')::uuid;
    select * into v_old from public.nail_appointments where owner_id = v_owner and id = v_id;
    if not found then raise exception using errcode = '22023', message = 'INVALID_APPOINTMENT'; end if;
    if v_old.deleted_at is not null then raise exception 'DELETED_APPOINTMENT'; end if;
    if v_old.status not in ('scheduled','completed') then raise exception 'INACTIVE_APPOINTMENT'; end if;
    select coalesce(sum(amount),0) into v_paid from public.nail_payments where owner_id = v_owner and appointment_id = v_id;
    v_amount := (v_payment->>'amount')::integer;
    if v_paid + v_amount > v_old.price then raise exception 'PAYMENT_EXCEEDS_TOTAL'; end if;
    insert into public.nail_payments(owner_id, id, appointment_id, amount, payment_date, method, kind)
      values(v_owner, (v_payment->>'id')::uuid, v_id, v_amount, (v_payment->>'date')::date, v_payment->>'method', case when v_paid = 0 and v_amount < v_old.price then 'deposit' else 'balance' end);
  elsif v_type = 'expense.add' then
    v_data := p_command->'expense';
    insert into public.nail_expenses(owner_id, id, description, amount, expense_date, category, method)
      values(v_owner, (v_data->>'id')::uuid, trim(v_data->>'description'), (v_data->>'amount')::integer, (v_data->>'date')::date, v_data->>'category', v_data->>'method');
  elsif v_type = 'availability.save' then
    if jsonb_typeof(p_command->'days') <> 'array' or jsonb_array_length(p_command->'days') not between 1 and 366 then raise exception using errcode = '22023', message = 'INVALID_AVAILABILITY'; end if;
    for v_item in select value from jsonb_array_elements(p_command->'days') loop
      if jsonb_typeof(v_item->'times') <> 'array' then raise exception using errcode = '22023', message = 'INVALID_TIMES'; end if;
      select coalesce(array_agg(t order by t),'{}'::text[]) into v_times from jsonb_array_elements_text(v_item->'times') t;
      if exists(select 1 from unnest(v_times) t where t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') or cardinality(v_times) <> (select count(distinct t) from unnest(v_times) t) then raise exception using errcode = '22023', message = 'INVALID_TIMES'; end if;
      insert into public.nail_availability(owner_id, available_date, times) values(v_owner, (v_item->>'date')::date, v_times)
        on conflict (owner_id, available_date) do update set times = excluded.times;
    end loop;
  elsif v_type = 'messages.templates' then
    v_data:=p_command->'templates';
    if jsonb_typeof(v_data) is distinct from 'object' or v_data-'confirmation'-'reminder'-'return'<>'{}'::jsonb or not(v_data ? 'confirmation' and v_data ? 'reminder') then raise exception using errcode='22023',message='INVALID_TEMPLATE'; end if;
    for v_key in select jsonb_object_keys(v_data) loop
      v_allowed:=case when v_key='return' then array['cliente','ultimo_procedimento','data_ultimo_atendimento','dias_sem_atendimento','atelie'] else array['cliente','data','horario','procedimentos','endereco','valor','sinal','saldo','pagamento','atelie'] end;
      if jsonb_typeof(v_data->v_key) is distinct from 'string' or length(trim(v_data->>v_key)) not between 1 and 2000 then raise exception using errcode='22023',message='INVALID_TEMPLATE'; end if;
      if exists(select 1 from regexp_matches(v_data->>v_key,'\{([^{}]*)\}','g') m where not(m[1]=any(v_allowed))) or regexp_replace(v_data->>v_key,'\{[^{}]*\}','','g') ~ '[{}]' then raise exception using errcode='22023',message='INVALID_TEMPLATE'; end if;
    end loop;
    update public.nail_accounts set message_templates=message_templates||v_data where owner_id=v_owner;
  elsif v_type='retention.settings' then
    if (p_command->>'inactiveAfterDays')::integer not between 1 and 365 then raise exception using errcode='22023',message='INVALID_COMMAND'; end if;
    update public.nail_accounts set inactive_after_days=(p_command->>'inactiveAfterDays')::integer where owner_id=v_owner;
  elsif v_type='appointment.delete' then
    v_id:=(p_command->>'id')::uuid;
    select to_jsonb(a) into v_before from public.nail_appointments a where owner_id=v_owner and id=v_id and deleted_at is null;
    if not found then raise exception using errcode='22023',message='INVALID_APPOINTMENT'; end if;
    perform public.nail_delete_appointment(v_owner,v_id,p_command->'refund');
  elsif v_type='client.delete' then
    v_id:=(p_command->>'id')::uuid;
    select to_jsonb(c) into v_before from public.nail_clients c where owner_id=v_owner and id=v_id and deleted_at is null;
    if not found then raise exception 'DELETED_CLIENT'; end if;
    if jsonb_typeof(p_command->'appointmentIds') is distinct from 'array' or jsonb_typeof(p_command->'refunds') is distinct from 'array' or jsonb_array_length(p_command->'refunds')>1000 or jsonb_array_length(p_command->'appointmentIds')>1000 then raise exception using errcode='22023',message='INVALID_COMMAND'; end if;
    select coalesce(array_agg(x::uuid order by x::uuid),'{}'::uuid[]) into v_ids from jsonb_array_elements_text(p_command->'appointmentIds') x;
    select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_actual from public.nail_future_appointments(v_owner,v_id);
    if v_ids<>v_actual then raise exception 'STALE_DELETE_PLAN'; end if;
    if exists(select 1 from jsonb_array_elements(p_command->'refunds') r where not((r->>'appointmentId')::uuid=any(v_ids))) or (select count(*)<>count(distinct r->>'appointmentId') from jsonb_array_elements(p_command->'refunds') r) then raise exception using errcode='22023',message='INVALID_REFUND'; end if;
    v_before:=v_before||jsonb_build_object('appointmentIds',to_jsonb(v_ids));
    for v_old in select * from public.nail_future_appointments(v_owner,v_id) loop
      v_refund:=null;
      select value into v_refund from jsonb_array_elements(p_command->'refunds') where value->>'appointmentId'=v_old.id::text;
      perform public.nail_delete_appointment(v_owner,v_old.id,v_refund);
    end loop;
    update public.nail_clients set deleted_at=now() where owner_id=v_owner and id=v_id;
  elsif v_type='return.sent' then
    if jsonb_typeof(p_command->'sent') is distinct from 'boolean' then raise exception using errcode='22023',message='INVALID_COMMAND'; end if;
    v_id:=(p_command->>'clientId')::uuid;
    if not exists(select 1 from public.nail_clients where owner_id=v_owner and id=v_id and deleted_at is null) then raise exception 'DELETED_CLIENT'; end if;
    select * into v_old from public.nail_appointments where owner_id=v_owner and client_id=v_id and status='completed' and deleted_at is null and appointment_date<=(now() at time zone 'America/Sao_Paulo')::date order by appointment_date desc,start_time desc,id desc limit 1;
    if v_old.id is null or v_old.id<>(p_command->>'appointmentId')::uuid then raise exception 'MESSAGE_CHANGED'; end if;
    if (p_command->>'sent')::boolean then
      v_data:=public.nail_return_context(v_owner,v_old.id);
      if p_command->'context' is distinct from v_data then raise exception 'MESSAGE_CHANGED'; end if;
      insert into public.nail_messages(owner_id,appointment_id,kind,context) values(v_owner,v_old.id,'return',v_data) on conflict(owner_id,appointment_id,kind) do update set context=excluded.context,sent_at=now();
    else delete from public.nail_messages where owner_id=v_owner and appointment_id=v_old.id and kind='return'; end if;
  elsif v_type = 'business.save' then
    v_data := p_command->'business';
    update public.nail_accounts set business_name = trim(v_data->>'name'), professional = trim(v_data->>'professional'), phone = v_data->>'phone', address = coalesce(v_data->>'address', address) where owner_id = v_owner;
  elsif v_type = 'message.sent' then
    v_id := (p_command->>'appointmentId')::uuid;
    if p_command->>'kind' not in ('confirmation','reminder') or jsonb_typeof(p_command->'sent') <> 'boolean' then raise exception using errcode='22023', message='INVALID_COMMAND'; end if;
    select * into v_old from public.nail_appointments where owner_id=v_owner and id=v_id;
    if not found then raise exception using errcode='22023', message='INVALID_APPOINTMENT'; end if;
    if v_old.deleted_at is not null then raise exception 'DELETED_APPOINTMENT'; end if;
    if (p_command->>'sent')::boolean then
      if v_old.status <> 'scheduled' then raise exception 'INACTIVE_APPOINTMENT'; end if;
      v_data := public.nail_message_context(v_owner,v_id);
      if p_command->'context' is distinct from v_data then raise exception 'MESSAGE_CHANGED'; end if;
      insert into public.nail_messages(owner_id,appointment_id,kind,context) values(v_owner,v_id,p_command->>'kind',v_data)
      on conflict(owner_id,appointment_id,kind) do update set context=excluded.context,sent_at=now();
    else
      delete from public.nail_messages where owner_id=v_owner and appointment_id=v_id and kind=p_command->>'kind';
    end if;
  else
    raise exception using errcode = '22023', message = 'INVALID_COMMAND';
  end if;
  update public.nail_accounts set revision = revision + 1 where owner_id = v_owner;
  insert into public.nail_requests(owner_id, request_id, command, previous_values) values(v_owner, p_request_id, p_command, v_before);
  return public.nail_read_workspace();
end $$;

revoke all on function public.nail_read_workspace(),public.nail_apply_command(uuid,bigint,jsonb) from public,anon;
grant execute on function public.nail_read_workspace(),public.nail_apply_command(uuid,bigint,jsonb) to authenticated;

create or replace function public.nail_claim_push(p_limit integer default 20,p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.nail_push_subscriptions%rowtype; v_items jsonb; v_result jsonb:='[]'::jsonb; v_local timestamp:=p_now at time zone 'America/Sao_Paulo';
begin
  for s in select p.* from public.nail_push_subscriptions p join public.nail_accounts b on b.owner_id=p.owner_id and b.active where p.retry_after<=now() order by p.retry_after limit least(greatest(p_limit,1),20) for update of p skip locked loop
    select coalesce(jsonb_agg(jsonb_build_object('appointmentId',a.id,'fingerprint',md5(public.nail_message_context(a.owner_id,a.id)::text))), '[]'::jsonb) into v_items
    from public.nail_appointments a
    where a.owner_id=s.owner_id and a.deleted_at is null and exists(select 1 from public.nail_clients c where c.owner_id=a.owner_id and c.id=a.client_id and c.deleted_at is null) and a.status='scheduled' and not a.time_unknown and a.appointment_date+a.start_time>=v_local
      and (a.appointment_date-1)+time '09:00'<=v_local
      and not exists(select 1 from public.nail_messages m where m.owner_id=a.owner_id and m.appointment_id=a.id and m.kind='reminder' and m.context=public.nail_message_context(a.owner_id,a.id))
      and not exists(select 1 from public.nail_push_deliveries d where d.subscription_id=s.id and d.appointment_id=a.id and d.fingerprint=md5(public.nail_message_context(a.owner_id,a.id)::text));
    update public.nail_push_subscriptions set retry_after=now()+interval '5 minutes' where id=s.id;
    if jsonb_array_length(v_items)>0 then
      v_result:=v_result||jsonb_build_array(jsonb_build_object('id',s.id,'subscription',jsonb_build_object('endpoint',s.endpoint,'keys',jsonb_build_object('p256dh',s.p256dh,'auth',s.auth)),'items',v_items));
    end if;
  end loop;
  return v_result;
end $$;

revoke all on function public.nail_claim_push(integer,timestamptz) from public,anon,authenticated;
grant execute on function public.nail_claim_push(integer,timestamptz) to nail_push_worker;



commit;
