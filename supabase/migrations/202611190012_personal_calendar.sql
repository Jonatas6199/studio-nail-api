begin;
create table nail_private.deposit_date_adjustments (batch uuid not null,owner_id uuid not null,payment_id uuid not null,old_date date not null,new_date date not null,applied_at timestamptz not null default now(),primary key(batch,owner_id,payment_id));
revoke all on nail_private.deposit_date_adjustments from public,anon,authenticated;
create table public.nail_personal_events (
 owner_id uuid not null references public.nail_accounts(owner_id),id uuid not null,
 title text not null check(length(trim(title)) between 1 and 120),start_at timestamptz not null,end_at timestamptz not null check(end_at>start_at),all_day boolean not null default false,
 source text not null check(source in ('manual','google')),calendar_id text,google_id text,calendar_name text,url text check(url is null or length(url)<=2048 and url ~ '^https://(calendar\.google\.com|www\.google\.com)/'),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),primary key(owner_id,id),unique(owner_id,calendar_id,google_id)
);
alter table public.nail_personal_events enable row level security;
create policy nail_personal_read on public.nail_personal_events for select to authenticated using(owner_id=(select auth.uid()) and exists(select 1 from public.nail_accounts where owner_id=(select auth.uid()) and active));
revoke all on public.nail_personal_events from public,anon,authenticated;
grant select on public.nail_personal_events to authenticated;
alter table public.nail_accounts add column notification_time time not null default '07:00';

create function public.nail_read_revision() returns bigint language plpgsql security definer set search_path='' as $$
declare v_revision bigint;
begin
 select revision into v_revision from public.nail_accounts where owner_id=auth.uid() and active;
 if not found then raise exception using errcode='42501',message='ACCOUNT_NOT_ALLOWED';end if;
 return v_revision;
end $$;
revoke all on function public.nail_read_revision() from public,anon;
grant execute on function public.nail_read_revision() to authenticated;

create function public.nail_has_personal_conflict(p_owner uuid,p_date date,p_time time,p_duration integer) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.nail_personal_events where owner_id=p_owner and start_at<((p_date+p_time) at time zone 'America/Sao_Paulo')+make_interval(mins=>p_duration) and end_at>((p_date+p_time) at time zone 'America/Sao_Paulo'))
$$;
revoke all on function public.nail_has_personal_conflict(uuid,date,time,integer) from public,anon,authenticated;

create table nail_private.google_connections (
 owner_id uuid primary key references public.nail_accounts(owner_id),credentials text not null,
 calendars jsonb not null default '[]'::jsonb,last_sync timestamptz,sync_until timestamptz not null default '-infinity',lease uuid,last_error text
);
revoke all on nail_private.google_connections from public,anon,authenticated;
create function public.nail_google(p_action text,p_data jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid();v_revision bigint;v_connection nail_private.google_connections%rowtype;v_item jsonb;v_changed integer:=0;v_count integer;v_id uuid;
begin
 select revision into v_revision from public.nail_accounts where owner_id=v_owner and active for update;
 if not found then raise exception using errcode='42501',message='ACCOUNT_NOT_ALLOWED';end if;
 select * into v_connection from nail_private.google_connections where owner_id=v_owner;
 if p_action='connect' then
  if jsonb_typeof(p_data->'credentials') is distinct from 'string' or length(p_data->>'credentials') not between 20 and 20000 then raise exception 'INVALID_GOOGLE_DATA';end if;
  insert into nail_private.google_connections(owner_id,credentials) values(v_owner,p_data->>'credentials') on conflict(owner_id) do update set credentials=excluded.credentials,calendars='[]'::jsonb,last_sync=null,sync_until='-infinity',lease=null,last_error=null;
  delete from public.nail_personal_events where owner_id=v_owner and source='google';get diagnostics v_changed=row_count;
 elsif p_action='refresh' then
  if v_connection.owner_id is null or jsonb_typeof(p_data->'credentials') is distinct from 'string' or length(p_data->>'credentials') not between 20 and 20000 then raise exception 'INVALID_GOOGLE_DATA';end if;
  update nail_private.google_connections set credentials=p_data->>'credentials' where owner_id=v_owner and credentials=p_data->>'expected';
 elsif p_action='credentials' then
  if v_connection.owner_id is null then return null;end if;
  return jsonb_build_object('credentials',v_connection.credentials,'calendars',v_connection.calendars);
 elsif p_action='select' then
  if v_connection.owner_id is null or jsonb_typeof(p_data->'calendars') is distinct from 'array' or jsonb_array_length(p_data->'calendars')>10 then raise exception 'INVALID_GOOGLE_DATA';end if;
  if exists(select 1 from jsonb_array_elements(p_data->'calendars') c where jsonb_typeof(c)<>'string' or length(c#>>'{}') not between 1 and 1024) or (select count(*)<>count(distinct c) from jsonb_array_elements(p_data->'calendars') c) then raise exception 'INVALID_GOOGLE_DATA';end if;
  if v_connection.calendars is distinct from p_data->'calendars' then
   update nail_private.google_connections set calendars=p_data->'calendars',last_sync=null,sync_until='-infinity',lease=null where owner_id=v_owner;
   delete from public.nail_personal_events where owner_id=v_owner and source='google' and not(calendar_id in(select jsonb_array_elements_text(p_data->'calendars')));get diagnostics v_changed=row_count;
  end if;
 elsif p_action='claim' then
  if v_connection.owner_id is null or v_connection.sync_until>now() or (not coalesce((p_data->>'force')::boolean,false) and v_connection.last_sync>now()-interval '5 minutes') or v_connection.last_sync>now()-interval '10 seconds' then return null;end if;
  v_id:=gen_random_uuid();update nail_private.google_connections set sync_until=now()+interval '90 seconds',lease=v_id where owner_id=v_owner;
  return jsonb_build_object('lease',v_id,'credentials',v_connection.credentials,'calendars',v_connection.calendars);
 elsif p_action='finish' then
  if v_connection.owner_id is null or v_connection.lease is null or v_connection.lease is distinct from (p_data->>'lease')::uuid then raise exception 'STALE_GOOGLE_SYNC';end if;
  if jsonb_typeof(p_data->'events') is distinct from 'array' or jsonb_array_length(p_data->'events')>10000 then raise exception 'INVALID_GOOGLE_DATA';end if;
  for v_item in select value from jsonb_array_elements(p_data->'events') loop
   if not coalesce(v_connection.calendars ? (v_item->>'calendarId'),false) or v_item->>'googleId' is null or length(v_item->>'googleId') not between 1 and 1024 then raise exception 'INVALID_GOOGLE_DATA';end if;
   insert into public.nail_personal_events(owner_id,id,title,start_at,end_at,all_day,source,calendar_id,google_id,calendar_name,url)
    values(v_owner,gen_random_uuid(),v_item->>'title',(v_item->>'start')::timestamptz,(v_item->>'end')::timestamptz,(v_item->>'allDay')::boolean,'google',v_item->>'calendarId',v_item->>'googleId',left(v_item->>'calendarName',160),v_item->>'url')
    on conflict(owner_id,calendar_id,google_id) do update set title=excluded.title,start_at=excluded.start_at,end_at=excluded.end_at,all_day=excluded.all_day,calendar_name=excluded.calendar_name,url=excluded.url,updated_at=now()
    where (nail_personal_events.title,nail_personal_events.start_at,nail_personal_events.end_at,nail_personal_events.all_day,nail_personal_events.calendar_name,nail_personal_events.url) is distinct from (excluded.title,excluded.start_at,excluded.end_at,excluded.all_day,excluded.calendar_name,excluded.url);
   get diagnostics v_count=row_count;v_changed:=v_changed+v_count;
  end loop;
  delete from public.nail_personal_events e where owner_id=v_owner and source='google' and not exists(select 1 from jsonb_array_elements(p_data->'events') item where item->>'calendarId'=e.calendar_id and item->>'googleId'=e.google_id);get diagnostics v_count=row_count;v_changed:=v_changed+v_count;
  update nail_private.google_connections set last_sync=now(),sync_until='-infinity',lease=null,last_error=null where owner_id=v_owner;
 elsif p_action='fail' then
  if v_connection.lease=(p_data->>'lease')::uuid then update nail_private.google_connections set sync_until=now()+interval '60 seconds',lease=null,last_error=left(p_data->>'message',200) where owner_id=v_owner;end if;
 elsif p_action='disconnect' then
  delete from nail_private.google_connections where owner_id=v_owner;
  delete from public.nail_personal_events where owner_id=v_owner and source='google';get diagnostics v_changed=row_count;
 elsif p_action<>'status' then raise exception 'INVALID_GOOGLE_ACTION';
 end if;
 if v_changed>0 then update public.nail_accounts set revision=revision+1 where owner_id=v_owner returning revision into v_revision;end if;
 select * into v_connection from nail_private.google_connections where owner_id=v_owner;
 return jsonb_build_object('connected',v_connection.owner_id is not null,'calendars',coalesce(v_connection.calendars,'[]'::jsonb),'lastSync',v_connection.last_sync,'error',v_connection.last_error,'revision',v_revision);
end $$;
revoke all on function public.nail_google(text,jsonb) from public,anon;
grant execute on function public.nail_google(text,jsonb) to authenticated;

create or replace function public.nail_read_workspace() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := auth.uid(); v_account public.nail_accounts%rowtype;
begin
  select * into v_account from public.nail_accounts where owner_id = v_owner and active for share;
  if v_owner is null or v_account.owner_id is null then raise exception using errcode = '42501', message = 'ACCOUNT_NOT_ALLOWED'; end if;
  return jsonb_build_object('revision', v_account.revision, 'data', jsonb_build_object(
    'version', 1,
    'notifications',jsonb_build_object('time',to_char(v_account.notification_time,'HH24:MI')),
    'personalEvents',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'start',e.start_at,'end',e.end_at,'allDay',e.all_day,'source',e.source)||case when e.calendar_name is not null then jsonb_build_object('calendarName',e.calendar_name) else '{}'::jsonb end||case when e.url is not null then jsonb_build_object('url',e.url) else '{}'::jsonb end order by e.start_at,e.id) from public.nail_personal_events e where owner_id=v_owner),'[]'::jsonb),
    'retention', jsonb_build_object('inactiveAfterDays',v_account.inactive_after_days,'longIntervalDays',v_account.long_interval_days),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'appointmentId',r.appointment_id,'clientName',c.name,'amount',r.amount,'date',r.refund_date,'method',r.method) order by r.refund_date,r.id) from public.nail_refunds r join public.nail_appointments a on a.owner_id=r.owner_id and a.id=r.appointment_id join public.nail_clients c on c.owner_id=a.owner_id and c.id=a.client_id where r.owner_id=v_owner),'[]'::jsonb),
    'returnMessages', coalesce((select jsonb_agg(jsonb_build_object('clientId',a.client_id,'appointmentId',m.appointment_id,'context',m.context,'sentAt',m.sent_at)) from public.nail_messages m join public.nail_appointments a on a.owner_id=m.owner_id and a.id=m.appointment_id join public.nail_clients c on c.owner_id=a.owner_id and c.id=a.client_id where m.owner_id=v_owner and m.kind='return' and a.deleted_at is null and c.deleted_at is null),'[]'::jsonb),
    'intervalMessages', coalesce((select jsonb_agg(jsonb_build_object('clientId',a.client_id,'appointmentId',m.appointment_id,'context',m.context,'sentAt',m.sent_at)) from public.nail_messages m join public.nail_appointments a on a.owner_id=m.owner_id and a.id=m.appointment_id join public.nail_clients c on c.owner_id=a.owner_id and c.id=a.client_id where m.owner_id=v_owner and m.kind='interval' and a.deleted_at is null and c.deleted_at is null),'[]'::jsonb),
    'messageTemplates', v_account.message_templates,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('appointmentId', m.appointment_id, 'kind', m.kind, 'context', m.context, 'sentAt', m.sent_at)) from public.nail_messages m where m.owner_id = v_owner and m.kind in ('confirmation','reminder','aftercare','cancellation') and exists(select 1 from public.nail_appointments a where a.owner_id=m.owner_id and a.id=m.appointment_id and a.deleted_at is null)), '[]'::jsonb),
    'business', jsonb_build_object('name', v_account.business_name, 'professional', v_account.professional, 'phone', v_account.phone, 'address', v_account.address),
    'clients', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'notes', c.notes, 'color', c.color) || case when c.deleted_at is not null then jsonb_build_object('deletedAt',c.deleted_at) else '{}'::jsonb end order by c.name) from public.nail_clients c where owner_id = v_owner), '[]'::jsonb),
    'procedures', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'description', p.description, 'price', p.price, 'duration', p.duration, 'active', p.active) order by p.created_at, p.id) from public.nail_procedures p where owner_id = v_owner), '[]'::jsonb),
    'appointments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'clientId', a.client_id, 'date', a.appointment_date, 'time', to_char(a.start_time, 'HH24:MI'), 'duration', a.duration, 'procedures', a.procedures, 'price', a.price, 'notes', a.notes, 'status', a.status, 'overlapConfirmed', a.overlap_confirmed) || case when a.additional_price>0 then jsonb_build_object('additionalPrice',a.additional_price,'additionalDescription',a.additional_description) else '{}'::jsonb end || case when a.price_pending then jsonb_build_object('pricePending',true) else '{}'::jsonb end || case when a.time_unknown then jsonb_build_object('timeUnknown',true) else '{}'::jsonb end order by a.appointment_date, a.start_time, a.id) from public.nail_appointments a where owner_id = v_owner and a.deleted_at is null), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'appointmentId',p.appointment_id,'amount',p.amount,'date',p.payment_date,'method',p.method,'kind',p.kind,'clientName',c.name,'appointmentDate',a.appointment_date,'deletedAppointment',a.deleted_at is not null)||case when a.additional_price>0 then jsonb_build_object('additionalAmount',least(p.amount,greatest(0,p.running_total-(a.price-a.additional_price)))) else '{}'::jsonb end order by p.created_at,p.id) from (select p.*,sum(p.amount) over(partition by p.owner_id,p.appointment_id order by p.created_at,p.id rows between unbounded preceding and current row) as running_total from public.nail_payments p where p.owner_id=v_owner) p join public.nail_appointments a on a.owner_id=p.owner_id and a.id=p.appointment_id join public.nail_clients c on c.owner_id=a.owner_id and c.id=a.client_id),'[]'::jsonb),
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
  v_additional integer; v_description text; v_ids uuid[]; v_actual uuid[]; v_key text; v_allowed text[]; v_refund jsonb;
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

  if v_type='notifications.settings' then
    if p_command->>'time' is null or p_command->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception using errcode='22023',message='INVALID_TIME';end if;
    update public.nail_accounts set notification_time=(p_command->>'time')::time where owner_id=v_owner;
  elsif v_type='personal.save' then
    v_data:=p_command->'event';v_id:=(v_data->>'id')::uuid;
    if exists(select 1 from public.nail_personal_events where owner_id=v_owner and id=v_id and source<>'manual') then raise exception 'GOOGLE_EVENT_READONLY';end if;
    insert into public.nail_personal_events(owner_id,id,title,start_at,end_at,all_day,source) values(v_owner,v_id,trim(v_data->>'title'),(v_data->>'start')::timestamptz,(v_data->>'end')::timestamptz,(v_data->>'allDay')::boolean,'manual') on conflict(owner_id,id) do update set title=excluded.title,start_at=excluded.start_at,end_at=excluded.end_at,all_day=excluded.all_day,updated_at=now();
  elsif v_type='personal.delete' then
    delete from public.nail_personal_events where owner_id=v_owner and id=(p_command->>'id')::uuid and source='manual';if not found then raise exception 'INVALID_PERSONAL_EVENT';end if;
  elsif v_type = 'client.save' then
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
    if v_price<coalesce(v_old.additional_price,0) or v_price_pending and coalesce(v_old.additional_price,0)>0 then raise exception 'ADDITIONAL_EXCEEDS_TOTAL'; end if;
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
      if public.nail_has_personal_conflict(v_owner,v_date,v_time,v_duration) and not v_confirm then raise exception 'PERSONAL_OVERLAP';end if;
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
      if public.nail_has_personal_conflict(v_owner,v_old.appointment_date,v_old.start_time,v_old.duration) and not v_confirm then raise exception 'PERSONAL_OVERLAP';end if;
      if v_has_overlap and not v_confirm then raise exception 'OVERLAP'; end if;
    end if;
    v_price:=v_old.price; v_additional:=v_old.additional_price; v_description:=v_old.additional_description;
    if v_type='appointment.complete' then
      if v_old.status='completed' then raise exception 'ALREADY_COMPLETED'; end if;
      v_before:=to_jsonb(v_old);
      if p_command ? 'additional' then
        v_data:=p_command->'additional';
        if jsonb_typeof(v_data) is distinct from 'object' or v_data-'amount'-'description'<>'{}'::jsonb or jsonb_typeof(v_data->'amount') is distinct from 'number' or jsonb_typeof(v_data->'description') is distinct from 'string' then raise exception using errcode='22023',message='INVALID_ADDITIONAL'; end if;
        if (v_data->>'amount')::numeric not between 0 and 100000000 or (v_data->>'amount')::numeric<>trunc((v_data->>'amount')::numeric) or length(v_data->>'description')>200 then raise exception using errcode='22023',message='INVALID_ADDITIONAL'; end if;
        v_additional:=(v_data->>'amount')::integer; v_description:=case when v_additional>0 then trim(v_data->>'description') else '' end;
        if v_old.price_pending and v_additional>0 then raise exception using errcode='22023',message='INVALID_ADDITIONAL'; end if;
        v_price:=v_old.price-v_old.additional_price+v_additional;
        if v_price>100000000 then raise exception using errcode='22023',message='INVALID_ADDITIONAL'; end if;
      end if;
      select coalesce(sum(amount),0) into v_paid from public.nail_payments where owner_id=v_owner and appointment_id=v_id;
      if v_price<v_paid then raise exception 'PRICE_BELOW_PAID'; end if;
      v_payment:=p_command->'payment';
      if v_payment is not null and v_payment<>'null'::jsonb then
        if v_old.price_pending or v_payment->>'appointmentId'<>v_id::text then raise exception using errcode='22023',message='INVALID_PAYMENT'; end if;
        select coalesce(sum(amount),0) into v_paid from public.nail_payments where owner_id=v_owner and appointment_id=v_id;
        v_amount:=(v_payment->>'amount')::integer;
        if v_amount<=0 then raise exception using errcode='22023',message='INVALID_PAYMENT'; end if;
        if v_paid+v_amount>v_price then raise exception 'PAYMENT_EXCEEDS_TOTAL'; end if;
        insert into public.nail_payments(owner_id,id,appointment_id,amount,payment_date,method,kind) values(v_owner,(v_payment->>'id')::uuid,v_id,v_amount,(v_payment->>'date')::date,v_payment->>'method',case when v_paid=0 and v_amount<v_price then 'deposit' else 'balance' end);
      end if;
    end if;
    if v_status='cancelled' and not v_old.time_unknown then
      insert into public.nail_availability(owner_id,available_date,times) values(v_owner,v_old.appointment_date,array[to_char(v_old.start_time,'HH24:MI')]) on conflict(owner_id,available_date) do update set times=(select array_agg(distinct t order by t) from unnest(nail_availability.times||excluded.times) t);
    end if;
    update public.nail_appointments set price=v_price,additional_price=v_additional,additional_description=v_description,status = v_status, overlap_confirmed = case when v_confirm then true else overlap_confirmed end, updated_at = now() where owner_id = v_owner and id = v_id;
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
    if jsonb_typeof(v_data) is distinct from 'object' or v_data-'confirmation'-'reminder'-'return'-'longInterval'-'aftercare'-'cancellation'<>'{}'::jsonb or not(v_data ? 'confirmation' and v_data ? 'reminder') then raise exception using errcode='22023',message='INVALID_TEMPLATE'; end if;
    for v_key in select jsonb_object_keys(v_data) loop
      v_allowed:=case when v_key='return' then array['cliente','ultimo_procedimento','data_ultimo_atendimento','dias_sem_atendimento','atelie'] when v_key='longInterval' then array['cliente','ultimo_procedimento','data_ultimo_atendimento','dias_sem_atendimento','atelie','data_proximo_atendimento','horario_proximo_atendimento','proximo_procedimento','intervalo_dias'] else array['cliente','data','horario','procedimentos','endereco','valor','sinal','saldo','pagamento','atelie','valor_base','adicional'] end;
      if jsonb_typeof(v_data->v_key) is distinct from 'string' or length(trim(v_data->>v_key)) not between 1 and 2000 then raise exception using errcode='22023',message='INVALID_TEMPLATE'; end if;
      if exists(select 1 from regexp_matches(v_data->>v_key,'\{([^{}]*)\}','g') m where not(m[1]=any(v_allowed))) or regexp_replace(v_data->>v_key,'\{[^{}]*\}','','g') ~ '[{}]' then raise exception using errcode='22023',message='INVALID_TEMPLATE'; end if;
    end loop;
    update public.nail_accounts set message_templates=message_templates||v_data where owner_id=v_owner;
  elsif v_type='retention.settings' then
    if (p_command->>'inactiveAfterDays')::integer not between 1 and 365 then raise exception using errcode='22023',message='INVALID_COMMAND'; end if;
    if p_command ? 'longIntervalDays' then
      if jsonb_typeof(p_command->'longIntervalDays') is distinct from 'number' then raise exception using errcode='22023',message='INVALID_COMMAND'; end if;
      if (p_command->>'longIntervalDays')::numeric not between 1 and 365 or (p_command->>'longIntervalDays')::numeric<>trunc((p_command->>'longIntervalDays')::numeric) then raise exception using errcode='22023',message='INVALID_COMMAND'; end if;
    end if;
    update public.nail_accounts set inactive_after_days=(p_command->>'inactiveAfterDays')::integer,long_interval_days=coalesce((p_command->>'longIntervalDays')::integer,long_interval_days) where owner_id=v_owner;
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
  elsif v_type='interval.sent' then
    if jsonb_typeof(p_command->'sent') is distinct from 'boolean' then raise exception using errcode='22023',message='INVALID_COMMAND'; end if;
    v_id:=(p_command->>'clientId')::uuid;
    if not exists(select 1 from public.nail_clients where owner_id=v_owner and id=v_id and deleted_at is null) then raise exception 'DELETED_CLIENT'; end if;
    select * into v_old from public.nail_appointments where owner_id=v_owner and client_id=v_id and id=(p_command->>'appointmentId')::uuid and deleted_at is null;
    if not found then raise exception using errcode='22023',message='INVALID_APPOINTMENT'; end if;
    if (p_command->>'sent')::boolean then
      v_data:=public.nail_interval_context(v_owner,v_old.id);
      if v_data is null or p_command->'context' is distinct from v_data then raise exception 'MESSAGE_CHANGED'; end if;
      insert into public.nail_messages(owner_id,appointment_id,kind,context) values(v_owner,v_old.id,'interval',v_data) on conflict(owner_id,appointment_id,kind) do update set context=excluded.context,sent_at=now();
    else delete from public.nail_messages where owner_id=v_owner and appointment_id=v_old.id and kind='interval'; end if;
  elsif v_type = 'business.save' then
    v_data := p_command->'business';
    update public.nail_accounts set business_name = trim(v_data->>'name'), professional = trim(v_data->>'professional'), phone = v_data->>'phone', address = coalesce(v_data->>'address', address) where owner_id = v_owner;
  elsif v_type = 'message.sent' then
    v_id := (p_command->>'appointmentId')::uuid;
    if p_command->>'kind' not in ('confirmation','reminder','aftercare','cancellation') or jsonb_typeof(p_command->'sent') <> 'boolean' then raise exception using errcode='22023', message='INVALID_COMMAND'; end if;
    select * into v_old from public.nail_appointments where owner_id=v_owner and id=v_id;
    if not found then raise exception using errcode='22023', message='INVALID_APPOINTMENT'; end if;
    if v_old.deleted_at is not null then raise exception 'DELETED_APPOINTMENT'; end if;
    if (p_command->>'sent')::boolean then
      if (p_command->>'kind' in ('confirmation','reminder') and v_old.status<>'scheduled') or (p_command->>'kind'='aftercare' and v_old.status<>'completed') or (p_command->>'kind'='cancellation' and v_old.status<>'cancelled') then raise exception 'INACTIVE_APPOINTMENT'; end if;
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

create or replace function public.nail_claim_push(p_limit integer default 20,p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.nail_push_subscriptions%rowtype; v_items jsonb; v_result jsonb:='[]'::jsonb; v_local timestamp:=p_now at time zone 'America/Sao_Paulo';
begin
  for s in select p.* from public.nail_push_subscriptions p join public.nail_accounts b on b.owner_id=p.owner_id and b.active where p.retry_after<=now() order by p.retry_after limit least(greatest(p_limit,1),20) for update of p skip locked loop
    select coalesce(jsonb_agg(jsonb_build_object('appointmentId',a.id,'fingerprint',md5(public.nail_message_context(a.owner_id,a.id)::text))), '[]'::jsonb) into v_items
    from public.nail_appointments a
    where a.owner_id=s.owner_id and a.deleted_at is null and exists(select 1 from public.nail_clients c where c.owner_id=a.owner_id and c.id=a.client_id and c.deleted_at is null) and a.status='scheduled' and not a.time_unknown and a.appointment_date+a.start_time>=v_local
      and (a.appointment_date-1)+(select notification_time from public.nail_accounts where owner_id=s.owner_id)<=v_local
      and not exists(select 1 from public.nail_messages m where m.owner_id=a.owner_id and m.appointment_id=a.id and m.kind='reminder' and m.context=public.nail_message_context(a.owner_id,a.id))
      and not exists(select 1 from public.nail_push_deliveries d where d.subscription_id=s.id and d.appointment_id=a.id and d.fingerprint=md5(public.nail_message_context(a.owner_id,a.id)::text));
    update public.nail_push_subscriptions set retry_after=now()+interval '5 minutes' where id=s.id;
    if jsonb_array_length(v_items)>0 then
      v_result:=v_result||jsonb_build_array(jsonb_build_object('id',s.id,'subscription',jsonb_build_object('endpoint',s.endpoint,'keys',jsonb_build_object('p256dh',s.p256dh,'auth',s.auth)),'items',v_items));
    end if;
  end loop;
  return v_result;
end $$;

revoke all on function public.nail_read_workspace(),public.nail_apply_command(uuid,bigint,jsonb) from public,anon;
grant execute on function public.nail_read_workspace(),public.nail_apply_command(uuid,bigint,jsonb) to authenticated;
commit;
