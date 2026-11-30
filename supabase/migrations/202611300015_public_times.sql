begin;
-- Only the free start is public. Procedure and duration are agreed on WhatsApp.
create function public.nail_public_times() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare b public.nail_accounts%rowtype;v_now timestamp:=statement_timestamp() at time zone 'America/Sao_Paulo';v_today date:=v_now::date;v_availability jsonb;
begin
 select * into b from public.nail_accounts order by created_at,owner_id limit 1;
 if b.owner_id is null or not b.active then return null;end if;
 select coalesce(jsonb_agg(jsonb_build_object('date',d.available_date,'times',d.times) order by d.available_date),'[]'::jsonb) into v_availability from (
  select a.available_date,jsonb_agg(t.value order by t.value) as times
  from public.nail_availability a cross join lateral (select distinct unnest(a.times) as value) t
  where a.owner_id=b.owner_id and a.available_date between v_today and v_today+30
   and a.available_date+t.value::time>v_now
   and not exists(select 1 from public.nail_appointments x where x.owner_id=b.owner_id and x.appointment_date=a.available_date and x.deleted_at is null and x.status in ('scheduled','completed')
    and (x.time_unknown or (x.start_time<=t.value::time and x.appointment_date+x.start_time+make_interval(mins=>x.duration)>a.available_date+t.value::time)))
   and not public.nail_has_personal_conflict(b.owner_id,a.available_date,t.value::time,1)
  group by a.available_date
 ) d;
 return jsonb_build_object('business',jsonb_build_object('name',b.business_name,'professional',b.professional,'phone',b.phone),'today',v_today,'maxDate',v_today+30,'timeZone','America/Sao_Paulo','availability',v_availability);
end $$;
revoke all on function public.nail_public_times() from public;
grant execute on function public.nail_public_times() to anon,authenticated;
-- The previous catalogue projection is no longer used by the public page.
revoke all on function public.nail_public_booking() from public,anon,authenticated;
commit;
