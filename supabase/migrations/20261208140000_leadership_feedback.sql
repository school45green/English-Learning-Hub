create table hub_internal.lead_feedback_profiles(
  role text primary key references hub_internal.leadership_accounts(role),
  author_name text not null check (length(btrim(author_name)) between 2 and 120)
);
create table hub_internal.lead_feedback_entries(
  id uuid primary key default gen_random_uuid(),
  role text not null references hub_internal.leadership_accounts(role),
  request_id uuid not null,
  author_name text not null,
  body text not null check (length(btrim(body)) between 1 and 8000),
  created_at timestamptz not null default now(),
  unique(role,request_id)
);
create index lead_feedback_role_date on hub_internal.lead_feedback_entries(role,created_at desc);
create table hub_internal.lead_feedback_seen(
  teacher_id uuid not null references auth.users(id) on delete cascade,
  role text not null references hub_internal.leadership_accounts(role),
  through_at timestamptz not null,
  primary key(teacher_id,role)
);
create table hub_internal.lead_pin_invites(
  role text primary key references hub_internal.leadership_accounts(role),
  invite_hash bytea not null unique,
  pin_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0 check(attempts between 0 and 5),
  used_at timestamptz
);
create table hub_internal.lead_pin_sessions(
  token_hash bytea primary key references hub_internal.lead_sessions(token_hash) on delete cascade,
  role text not null references hub_internal.leadership_accounts(role)
);
alter table hub_internal.lead_feedback_profiles enable row level security;
alter table hub_internal.lead_feedback_entries enable row level security;
alter table hub_internal.lead_feedback_seen enable row level security;
alter table hub_internal.lead_pin_invites enable row level security;
alter table hub_internal.lead_pin_sessions enable row level security;
revoke all on hub_internal.lead_feedback_profiles,hub_internal.lead_feedback_entries,hub_internal.lead_feedback_seen,
  hub_internal.lead_pin_invites,hub_internal.lead_pin_sessions from public,anon,authenticated;

create function hub_internal.lead_feedback_identity(p_token text,p_data jsonb)
returns text language sql stable set search_path='' as $$
  select a.role from hub_internal.leadership_accounts a
  where (
    p_token ~ '^[0-9a-f]{64}$' and (
      exists(select 1 from hub_internal.lead_sessions s
        where s.role=a.role and s.token_hash=extensions.digest(p_token,'sha256') and s.valid_until>now())
      or (a.session_hash=extensions.digest(p_token,'sha256') and a.session_until>now()))
  ) or (
    p_token is null and p_data->>'key' ~ '^[0-9a-f]{48}$'
    and a.role=p_data->>'login_role' and a.key_hash=extensions.digest(p_data->>'key','sha256')
  )
$$;

create function public.hub_lead_feedback(p_action text,p_data jsonb default '{}',p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who text;
  display_name text;
  entry_body text;
  receipt uuid;
  receipt_date timestamptz;
begin
  if p_action in ('teacher_status','teacher_list','teacher_seen','teacher_name') then
    if p_token is not null or not hub_internal.learning_teacher() then raise insufficient_privilege; end if;
    if p_action='teacher_status' then
      return (select coalesce(jsonb_object_agg(a.role,jsonb_build_object('name',p.author_name,
        'unread',(select count(*) from hub_internal.lead_feedback_entries e
          where e.role=a.role and e.created_at>coalesce(s.through_at,'-infinity'::timestamptz)))),'{}')
        from hub_internal.leadership_accounts a left join hub_internal.lead_feedback_profiles p on p.role=a.role
        left join hub_internal.lead_feedback_seen s on s.role=a.role and s.teacher_id=auth.uid()
        where a.role in ('principal','vice_principal'));
    end if;
    who:=p_data->>'role';
    if who is null or who not in ('principal','vice_principal') then raise insufficient_privilege; end if;
    if p_action='teacher_name' then
      display_name:=btrim(p_data->>'name');
      if coalesce(length(display_name),0) not between 2 and 120 then raise exception 'أدخلي الاسم المعتمد لصاحبة الحساب.'; end if;
      insert into hub_internal.lead_feedback_profiles(role,author_name) values(who,display_name)
        on conflict(role) do update set author_name=excluded.author_name;
      return to_jsonb(display_name);
    end if;
    if p_action='teacher_seen' then
      select e.created_at into strict receipt_date
        from hub_internal.lead_feedback_entries e where e.id=(p_data->>'id')::uuid and e.role=who;
      insert into hub_internal.lead_feedback_seen(teacher_id,role,through_at)
      values(auth.uid(),who,receipt_date)
        on conflict(teacher_id,role) do update set through_at=greatest(hub_internal.lead_feedback_seen.through_at,excluded.through_at);
      return 'true'::jsonb;
    end if;
  else
    who:=hub_internal.lead_feedback_identity(p_token,p_data);
    if who is null or who not in ('principal','vice_principal') then raise insufficient_privilege; end if;
    select author_name into display_name from hub_internal.lead_feedback_profiles where role=who;
    if p_action='send' then
      if display_name is null then raise exception 'يلزم ضبط اسم صاحبة الحساب من لوحة المعلمة قبل الإرسال.';end if;
      entry_body:=btrim(p_data->>'body');
      receipt:=(p_data->>'request')::uuid;
      if coalesce(length(entry_body),0) not between 1 and 8000 or receipt is null then
        raise exception 'اكتبي رأيكِ في مساحة الملاحظات بما لا يتجاوز 8000 حرف.';end if;
      insert into hub_internal.lead_feedback_entries(role,author_name,body,request_id)
      values(who,display_name,entry_body,receipt) on conflict(role,request_id) do nothing;
    elsif p_action<>'own' then
      raise insufficient_privilege;
    end if;
  end if;
  return jsonb_build_object('role',who,'name',display_name,
    'entries',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'author',e.author_name,'body',e.body,'at',e.created_at)
        order by e.created_at desc,e.id desc),'[]')
      from hub_internal.lead_feedback_entries e where e.role=who));
end $$;

-- The optional PIN is paired with an independent, expiring link. Permanent links use their existing flow.
create function public.hub_lead_feedback_pin(p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who text:=p_data->>'role';
  invite text;
  pin text;
  tok text;
  seed bytea;
  key_bytes bytea;
  item hub_internal.lead_pin_invites%rowtype;
begin
  if p_action='redeem' then
    if coalesce(p_data->>'invite','') !~ '^[a-f0-9]{64}$' or coalesce(p_data->>'pin','') !~ '^[0-9]{4}$' then return null;end if;
    select a.role into who from hub_internal.leadership_accounts a join hub_internal.lead_pin_invites i on i.role=a.role
      where i.invite_hash=extensions.digest(p_data->>'invite','sha256') and a.standing_hash is not null for update of a;
    if not found then return null;end if;
    select * into item from hub_internal.lead_pin_invites where role=who
      and invite_hash=extensions.digest(p_data->>'invite','sha256') for update;
    if not found or item.used_at is not null or item.expires_at<=now() or item.attempts>=5 then return null;end if;
    if extensions.crypt(p_data->>'pin',item.pin_hash)<>item.pin_hash then
      update hub_internal.lead_pin_invites set attempts=attempts+1 where role=item.role;
      return null;
    end if;
    update hub_internal.lead_pin_invites set used_at=now() where role=item.role;
    tok:=encode(extensions.gen_random_bytes(32),'hex');
    key_bytes:=extensions.digest(tok,'sha256');
    insert into hub_internal.lead_sessions(token_hash,role,valid_until) values(key_bytes,item.role,now()+interval '8 hours');
    insert into hub_internal.lead_pin_sessions(token_hash,role) values(key_bytes,item.role);
    return jsonb_build_object('token',tok);
  end if;
  if not hub_internal.learning_teacher() then raise insufficient_privilege;end if;
  if p_action='status' then
    return (select coalesce(jsonb_object_agg(role,jsonb_build_object('active',used_at is null and expires_at>now() and attempts<5,
      'expires',expires_at,'used',used_at is not null)),'{}') from hub_internal.lead_pin_invites);
  end if;
  if who is null or who not in ('principal','vice_principal') then raise insufficient_privilege; end if;
  perform 1 from hub_internal.leadership_accounts a where a.role=who for update;
  if p_action='issue' then
    if not exists(select 1 from hub_internal.leadership_accounts a where a.role=who and a.standing_hash is not null)
    then raise exception 'فعّلي حساب القيادة من إدارة الروابط أولًا.';end if;
    -- Rotating the temporary link leaves the permanent links and their sessions alone.
    seed:=extensions.gen_random_bytes(2);
    pin:=lpad(((get_byte(seed,0)*256+get_byte(seed,1))%10000)::text,4,'0');
    invite:=encode(extensions.gen_random_bytes(32),'hex');
    insert into hub_internal.lead_pin_invites(role,invite_hash,pin_hash,expires_at)
    values(who,extensions.digest(invite,'sha256'),extensions.crypt(pin,extensions.gen_salt('bf',8)),now()+interval '20 minutes')
    on conflict(role) do update set invite_hash=excluded.invite_hash,pin_hash=excluded.pin_hash,expires_at=excluded.expires_at,attempts=0,used_at=null;
    return jsonb_build_object('invite',invite,'pin',pin);
  elsif p_action='revoke' then
    update hub_internal.lead_pin_invites set expires_at=now() where role=who;
    update hub_internal.lead_sessions s set valid_until=now() from hub_internal.lead_pin_sessions p
    where s.token_hash=p.token_hash and p.role=who and s.valid_until>now();
    return 'true'::jsonb;
  end if;
  raise insufficient_privilege;
end $$;

revoke all on function hub_internal.lead_feedback_identity(text,jsonb),public.hub_lead_feedback(text,jsonb,text),
  public.hub_lead_feedback_pin(text,jsonb) from public,anon,authenticated;
grant execute on function public.hub_lead_feedback(text,jsonb,text),public.hub_lead_feedback_pin(text,jsonb) to anon,authenticated;
