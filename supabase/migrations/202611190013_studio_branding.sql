begin;
alter table public.nail_accounts alter column business_name set default 'Meu studio';
create table nail_private.branding (
 singleton boolean primary key default true check(singleton),owner_id uuid not null references public.nail_accounts(owner_id),
 image bytea check(octet_length(image) between 8 and 512000 and substring(image from 1 for 8)=decode('89504e470d0a1a0a','hex')),
 updated_at timestamptz not null default clock_timestamp()
);
revoke all on nail_private.branding from public,anon,authenticated;
create function public.nail_public_logo() returns text language sql stable security definer set search_path='' as $$
 select encode(b.image,'base64') from nail_private.branding b join public.nail_accounts a on a.owner_id=b.owner_id and a.active where b.singleton
$$;
revoke all on function public.nail_public_logo() from public;
grant execute on function public.nail_public_logo() to anon,authenticated;
create function public.nail_set_brand_logo(p_image text) returns bigint language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid();v_revision bigint;v_image bytea;
begin
 select revision into v_revision from public.nail_accounts where owner_id=v_owner and active for update;
 if not found then raise exception using errcode='42501',message='ACCOUNT_NOT_ALLOWED';end if;
 -- Branding is global for this single-professional application. Only its first
 -- provisioned account can change the public logo, even if another is enabled.
 if v_owner is distinct from (select owner_id from public.nail_accounts order by created_at,owner_id limit 1) then raise exception using errcode='42501',message='BRANDING_OWNER_REQUIRED';end if;
 if length(p_image)>700000 then raise exception 'INVALID_LOGO';end if;
 v_image:=decode(p_image,'base64');
 insert into nail_private.branding(singleton,owner_id,image) values(true,v_owner,v_image)
 on conflict(singleton) do update set image=excluded.image,updated_at=clock_timestamp() where branding.owner_id=v_owner;
 if not found then raise exception using errcode='42501',message='BRANDING_OWNER_REQUIRED';end if;
 update public.nail_accounts set revision=revision+1 where owner_id=v_owner returning revision into v_revision;
 return v_revision;
end $$;
revoke all on function public.nail_set_brand_logo(text) from public,anon;
grant execute on function public.nail_set_brand_logo(text) to authenticated;
commit;
