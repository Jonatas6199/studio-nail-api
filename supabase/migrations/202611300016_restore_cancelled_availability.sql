begin;
-- Record the exact missing starts repaired here; do not change appointments/payments.
create table nail_private.cancelled_availability_repairs (
 owner_id uuid not null references public.nail_accounts(owner_id),
 available_date date not null,start_time time not null,
 repaired_at timestamptz not null default clock_timestamp(),
 primary key(owner_id,available_date,start_time)
);
revoke all on nail_private.cancelled_availability_repairs from public,anon,authenticated;

insert into nail_private.cancelled_availability_repairs(owner_id,available_date,start_time)
 select distinct a.owner_id,a.appointment_date,a.start_time
 from public.nail_appointments a join public.nail_accounts b on b.owner_id=a.owner_id and b.active
 where a.status='cancelled' and a.deleted_at is null and not a.time_unknown
  and a.appointment_date+a.start_time>statement_timestamp() at time zone 'America/Sao_Paulo'
  and not exists(select 1 from public.nail_availability v where v.owner_id=a.owner_id and v.available_date=a.appointment_date and to_char(a.start_time,'HH24:MI')=any(v.times));

insert into public.nail_availability(owner_id,available_date,times)
 select owner_id,available_date,array_agg(to_char(start_time,'HH24:MI') order by start_time)
 from nail_private.cancelled_availability_repairs group by owner_id,available_date
 on conflict(owner_id,available_date) do update set times=(select array_agg(distinct t order by t) from unnest(nail_availability.times||excluded.times) t);

update public.nail_accounts set revision=revision+1
 where owner_id in(select owner_id from nail_private.cancelled_availability_repairs);
commit;
