create table hub_internal.lead_reusable_pin_links (
  role text primary key references hub_internal.leadership_accounts(role),
  vault_id uuid not null,
  invite_hash bytea not null unique,
  standing_version bytea not null,
  pin_hash text not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  revoked_at timestamptz
);
create table hub_internal.lead_reusable_pin_sessions (
  token_hash bytea primary key references hub_internal.lead_sessions(token_hash) on delete cascade,
  role text not null references hub_internal.leadership_accounts(role)
);
alter table hub_internal.lead_reusable_pin_links enable row level security;
alter table hub_internal.lead_reusable_pin_sessions enable row level security;
revoke all on hub_internal.lead_reusable_pin_links,hub_internal.lead_reusable_pin_sessions from public,anon,authenticated;

create function hub_internal.create_reusable_lead_pin(p_role text)
returns jsonb language plpgsql set search_path='' as $$
declare
  secret_id uuid;
  seed bytea;
  random_number integer;
  pin text;
  invite text;
  material jsonb;
begin
  -- Serialize issuance so the two roles get different PINs.
  perform pg_advisory_xact_lock(920451824);
  loop
    seed:=extensions.gen_random_bytes(2);
    random_number:=get_byte(seed,0)*256+get_byte(seed,1);
    continue when random_number>=60000;
    pin:=lpad((random_number%10000)::text,4,'0');
    exit when not exists(select 1 from hub_internal.lead_reusable_pin_links l
      where extensions.crypt(pin,l.pin_hash)=l.pin_hash);
  end loop;
  invite:=encode(extensions.gen_random_bytes(32),'hex');
  material:=jsonb_build_object('invite',invite,'pin',pin);
  select l.vault_id into secret_id from hub_internal.lead_reusable_pin_links l where l.role=p_role;
  if secret_id is null then
    secret_id:=vault.create_secret(material::text);
  else
    perform vault.update_secret(secret_id,material::text);
  end if;
  insert into hub_internal.lead_reusable_pin_links(role,vault_id,invite_hash,standing_version,pin_hash)
  select p_role,secret_id,extensions.digest(invite,'sha256'),a.standing_hash,extensions.crypt(pin,extensions.gen_salt('bf',8))
  from hub_internal.leadership_accounts a where a.role=p_role
  on conflict(role) do update set vault_id=excluded.vault_id,invite_hash=excluded.invite_hash,
    standing_version=excluded.standing_version,pin_hash=excluded.pin_hash,attempts=0,revoked_at=null;
  return material;
end $$;

create function public.hub_lead_reusable_pin(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who text:=p_data->>'role';
  chosen hub_internal.lead_reusable_pin_links%rowtype;
  token text;
  token_hash bytea;
  standing bytea;
begin
  if p_action='redeem' then
    if coalesce(p_data->>'invite','') !~ '^[0-9a-f]{64}$' or coalesce(p_data->>'pin','') !~ '^[0-9]{4}$' then return null;end if;
    select a.role into who from hub_internal.leadership_accounts a join hub_internal.lead_reusable_pin_links l on l.role=a.role
      where l.invite_hash=extensions.digest(p_data->>'invite','sha256')
      and a.standing_hash=l.standing_version for update of a;
    if not found then return null;end if;
    select l.* into chosen from hub_internal.lead_reusable_pin_links l
    where l.role=who and l.invite_hash=extensions.digest(p_data->>'invite','sha256') for update;
    if not found or chosen.revoked_at is not null or chosen.attempts>=5 then return null;end if;
    if extensions.crypt(p_data->>'pin',chosen.pin_hash)<>chosen.pin_hash then
      update hub_internal.lead_reusable_pin_links set attempts=attempts+1 where role=who;
      return null;
    end if;
    update hub_internal.lead_reusable_pin_links set attempts=0 where role=who and attempts>0;
    token:=encode(extensions.gen_random_bytes(32),'hex');
    token_hash:=extensions.digest(token,'sha256');
    insert into hub_internal.lead_sessions(token_hash,role,valid_until) values(token_hash,who,now()+interval '8 hours');
    insert into hub_internal.lead_reusable_pin_sessions(token_hash,role) values(token_hash,who);
    return jsonb_build_object('token',token);
  end if;
  if not hub_internal.learning_teacher() then raise insufficient_privilege; end if;
  if who is null or who not in ('principal','vice_principal') then raise insufficient_privilege;end if;
  select a.standing_hash into strict standing from hub_internal.leadership_accounts a where a.role=who for update;
  select l.* into chosen from hub_internal.lead_reusable_pin_links l where l.role=who;
  if p_action='status' then
    return jsonb_build_object('active',standing is not null and chosen.standing_version is not distinct from standing and chosen.revoked_at is null,
      'locked',coalesce(chosen.attempts>=5,false));
  end if;
  if p_action='show' then
    if standing is null or chosen.standing_version is distinct from standing or chosen.revoked_at is not null then
      raise exception 'لا يوجد رمز ثابت مفعّل لهذا الحساب.';
    end if;
    return (select decrypted_secret::jsonb from vault.decrypted_secrets where id=chosen.vault_id);
  end if;
  if p_action='unlock' then
    update hub_internal.lead_reusable_pin_links set attempts=0 where role=who and revoked_at is null;
    return 'true'::jsonb;
  end if;
  if p_action not in ('renew','revoke') or p_action is null then raise insufficient_privilege;end if;
  if p_action='renew' and standing is null then raise exception 'فعّلي حساب القيادة أولًا.';end if;
  update hub_internal.lead_sessions s set valid_until=now() from hub_internal.lead_reusable_pin_sessions r
    where s.token_hash=r.token_hash and r.role=who and s.valid_until>now();
  if p_action='renew' then return hub_internal.create_reusable_lead_pin(who);end if;
  update hub_internal.lead_reusable_pin_links set revoked_at=now() where role=who and revoked_at is null;
  return 'true'::jsonb;
end $$;

revoke all on function hub_internal.create_reusable_lead_pin(text),public.hub_lead_reusable_pin(text,jsonb) from public,anon,authenticated;
grant execute on function public.hub_lead_reusable_pin(text,jsonb) to anon,authenticated;
-- Prepare both active roles privately. Only an authenticated teacher can retrieve the link and PIN.
do $$
declare item text;
begin
  for item in select role from hub_internal.leadership_accounts where role in ('principal','vice_principal') and standing_hash is not null order by role
  loop
    perform hub_internal.create_reusable_lead_pin(item);
  end loop;
end $$;
