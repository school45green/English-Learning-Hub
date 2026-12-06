alter table hub_internal.student_sessions add column remembered boolean not null default false;
alter table hub_internal.student_codes add column last_family_reset_at timestamptz;

CREATE OR REPLACE FUNCTION public.hub_student_sign_in(p_class uuid, p_name text, p_pin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cred hub_internal.student_codes%rowtype;
  limits hub_internal.student_class_login_limits%rowtype;
  token text;
  checked_at timestamptz:=clock_timestamp();
  headers jsonb:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
  source text;
  source_tag text;
  source_count integer;
  secret_key bytea;
begin
  if p_class is null or p_name is null or length(p_name)>200 or p_name !~ '[^[:space:]]'
     or p_pin is null or p_pin !~ '^[0-9]{4}$' then return null; end if;
  perform 1 from public.school_classes c
  where c.id=p_class and c.archived_at is null and c.name not like '%تجريبي%' for share;
  if not found then return null; end if;

  secret_key:=hub_internal.student_pin_key();
  source:=coalesce(nullif(headers->>'cf-connecting-ip',''),
                   nullif(btrim(split_part(headers->>'x-forwarded-for',',',1)),''),'unknown');
  source_tag:=encode(extensions.hmac(convert_to('source:'||left(source,128),'UTF8'),secret_key,'sha256'),'hex');

  -- Serialize checks per class. A class-wide budget also limits requests that
  -- arrive from multiple sources or lack a reliable forwarded address.
  insert into hub_internal.student_class_login_limits(class_id,window_start)
  values(p_class,checked_at) on conflict(class_id) do nothing;
  select * into limits from hub_internal.student_class_login_limits where class_id=p_class for update;
  if limits.window_start<=checked_at-interval '30 minutes' then
    update hub_internal.student_class_login_limits
    set window_start=checked_at,failures=0,source_failures='{}' where class_id=p_class
    returning * into limits;
  end if;

  source_count:=coalesce((limits.source_failures->>source_tag)::integer,0);
  if limits.failures>=12 or source_count>=5 then return null; end if;

  select c.* into cred
  from hub_internal.student_pin_lookup l
  join hub_internal.student_codes c on c.student_id=l.student_id
  join public.students s on s.id=c.student_id and s.class_id=l.class_id
  where l.class_id=p_class and s.active and c.expires_at>checked_at
    and l.pin_tag=extensions.hmac(convert_to('pin:'||p_pin,'UTF8'),secret_key,'sha256')
  for update of c for share of s;
  if not found or extensions.crypt(p_pin,cred.pin_hash) is distinct from cred.pin_hash then
    update hub_internal.student_class_login_limits
    set failures=failures+1,source_failures=jsonb_set(source_failures,array[source_tag],to_jsonb(source_count+1))
    where class_id=p_class;
    return null;
  end if;

  token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into hub_internal.student_sessions(student_id,token_hash,credential_hash,expires_at)
  values(cred.student_id,extensions.digest(token,'sha256'),cred.invite_hash,now()+interval '2 hours')
  on conflict(student_id) do update set token_hash=excluded.token_hash,
    credential_hash=excluded.credential_hash,expires_at=excluded.expires_at,remembered=false;
  return jsonb_build_object('token',token,'dashboard',hub_internal.student_dashboard(cred.student_id));
end $function$;

create function public.hub_student_remember(p_token text, p_enable boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  saved hub_internal.student_sessions%rowtype;
  pin_expires timestamptz;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select q.* into saved
  from hub_internal.student_sessions q
  join hub_internal.student_codes c on c.student_id=q.student_id and c.invite_hash=q.credential_hash
  join public.students s on s.id=q.student_id and s.active
  join public.school_classes cl on cl.id=s.class_id and cl.archived_at is null
  where q.token_hash=extensions.digest(p_token,'sha256') and q.expires_at>now() and c.expires_at>now()
  for update of q;
  if not found then return null; end if;

  if p_enable then
    if not saved.remembered then
      select c.expires_at into pin_expires from hub_internal.student_codes c where c.student_id=saved.student_id;
      update hub_internal.student_sessions
      set remembered=true,expires_at=least(now()+interval '7 days',pin_expires)
      where student_id=saved.student_id;
    end if;
    return 'true'::jsonb;
  end if;
  if not saved.remembered then return null; end if;
  insert into hub_internal.star_days
  select r.student_id,(clock_timestamp() at time zone 'Asia/Riyadh')::date
  from hub_internal.star_roster() r where r.student_id=saved.student_id
  on conflict do nothing;
  return hub_internal.student_dashboard(saved.student_id);
end $$;

CREATE FUNCTION hub_internal.issue_student_pin(p_student uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  token text:=encode(extensions.gen_random_bytes(24),'hex');
  pin text;
  bytes bytea;
  n integer;
  student_class uuid;
  tag bytea;
  secret_key bytea:=hub_internal.student_pin_key();
begin
  select s.class_id into student_class from public.students s where s.id=p_student and s.active;
  if not found then raise exception 'Student unavailable'; end if;

  -- Share the lock used by bulk issuance. Lock the student's class assignment
  -- after it, so a concurrent move cannot leave the lookup in the old class.
  perform pg_advisory_xact_lock(hashtext(student_class::text));
  perform 1 from public.students s where s.id=p_student and s.active and s.class_id=student_class for share;
  if not found then raise exception 'Student unavailable'; end if;

  for attempt in 1..200 loop
    bytes:=extensions.gen_random_bytes(2);
    n:=get_byte(bytes,0)*256+get_byte(bytes,1);
    continue when n>=60000;
    pin:=lpad((n%10000)::text,4,'0');
    tag:=extensions.hmac(convert_to('pin:'||pin,'UTF8'),secret_key,'sha256');
    continue when exists (
      select 1 from hub_internal.student_pin_lookup l
      where l.class_id=student_class and l.pin_tag=tag
    );
    begin
      insert into hub_internal.student_codes(student_id,invite_hash,pin_hash,expires_at)
      values(p_student,extensions.digest(token,'sha256'),extensions.crypt(pin,extensions.gen_salt('bf',10)),now()+interval '90 days')
      on conflict(student_id) do update set invite_hash=excluded.invite_hash,pin_hash=excluded.pin_hash,
        expires_at=excluded.expires_at,failures=0,window_since=null;

      insert into hub_internal.student_pin_lookup(student_id,class_id,pin_tag)
      values(p_student,student_class,tag)
      on conflict(student_id) do update set class_id=excluded.class_id,pin_tag=excluded.pin_tag;
      return jsonb_build_object('invite',token,'pin',pin);
    exception when unique_violation then
      -- A student may have been moved into this class during issuance.
    end;
  end loop;
  raise exception 'تعذّر إصدار رمز فريد للفصل. أعيدي المحاولة.';
end $function$;
revoke all on function hub_internal.issue_student_pin(uuid) from public, anon, authenticated;

create or replace function public.hub_issue_student_code(p_student uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists(select 1 from public.staff_roles where user_id=auth.uid() and role='teacher') then
    raise exception 'Forbidden';
  end if;
  return hub_internal.issue_student_pin(p_student);
end $$;

create function public.hub_family_reset_student_pin(p_invite text,p_pin text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  pupil uuid;
  issued jsonb;
begin
  -- The current family verifier also locks the invitation and records failures.
  if hub_internal.hub_family(p_invite,p_pin,null) is null then return null; end if;
  select a.student_id into pupil
  from public.parent_access a
  join public.students s on s.id=a.student_id and s.active
  join public.school_classes cl on cl.id=s.class_id and cl.archived_at is null
  where a.invite_hash=extensions.digest(p_invite,'sha256') and a.revoked_at is null and a.expires_at>now();
  if not found then return null; end if;
  if exists(select 1 from hub_internal.student_codes
            where student_id=pupil and last_family_reset_at>now()-interval '24 hours') then
    return null;
  end if;
  issued:=hub_internal.issue_student_pin(pupil);
  update hub_internal.student_codes set last_family_reset_at=now() where student_id=pupil;
  return issued->>'pin';
end $$;

create table hub_internal.student_pin_requests (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.school_classes(id),
  typed_name text not null check (length(typed_name) between 1 and 200),
  submitted_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index student_open_pin_request on hub_internal.student_pin_requests(class_id,lower(typed_name))
where resolved_at is null;
create table hub_internal.student_pin_request_limits (
  class_id uuid primary key references public.school_classes(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null default 0,
  sources jsonb not null default '{}'
);
alter table hub_internal.student_pin_requests enable row level security;
alter table hub_internal.student_pin_request_limits enable row level security;
revoke all on hub_internal.student_pin_requests,hub_internal.student_pin_request_limits from public, anon, authenticated;

create function public.hub_request_student_pin(p_class uuid,p_name text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  entered_name text;
  rate hub_internal.student_pin_request_limits%rowtype;
  headers jsonb:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
  source text;
  tag text;
  source_count integer;
begin
  if p_name is null or length(p_name)>200 or p_class is null then return false; end if;
  entered_name:=btrim(regexp_replace(p_name,'[[:space:]]+',' ','g'));
  if entered_name='' or not exists(select 1 from public.hub_login_classes() c where c.id=p_class) then
    return false;
  end if;
  source:=coalesce(nullif(headers->>'cf-connecting-ip',''),
                   nullif(btrim(split_part(headers->>'x-forwarded-for',',',1)),''),'unknown');
  tag:=encode(extensions.hmac(convert_to('recovery:'||left(source,128),'UTF8'),
              hub_internal.student_pin_key(),'sha256'),'hex');
  insert into hub_internal.student_pin_request_limits(class_id,window_start)
  values(p_class,now()) on conflict(class_id) do nothing;
  select * into rate from hub_internal.student_pin_request_limits where class_id=p_class for update;
  if rate.window_start<=now()-interval '1 hour' then
    update hub_internal.student_pin_request_limits set window_start=now(),attempts=0,sources='{}'
    where class_id=p_class returning * into rate;
  end if;
  source_count:=coalesce((rate.sources->>tag)::integer,0);
  if rate.attempts>=12 or source_count>=3 then return false; end if;
  update hub_internal.student_pin_request_limits
  set attempts=attempts+1,sources=jsonb_set(sources,array[tag],to_jsonb(source_count+1))
  where class_id=p_class;
  -- The form is unverified. Do not look up the name or expose whether it exists.
  insert into hub_internal.student_pin_requests(class_id,typed_name) values(p_class,entered_name)
  on conflict(class_id,lower(typed_name)) where resolved_at is null do nothing;
  return true;
end $$;

create function public.hub_teacher_pin_requests(p_resolve uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists(select 1 from public.staff_roles where user_id=auth.uid() and role='teacher') then
    raise exception 'Forbidden';
  end if;
  if p_resolve is not null then
    update hub_internal.student_pin_requests set resolved_at=now() where id=p_resolve and resolved_at is null;
  end if;
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.submitted_at desc) from (
    select r.id,r.typed_name,c.name as class_name,r.submitted_at
    from hub_internal.student_pin_requests r join public.school_classes c on c.id=r.class_id
    where r.resolved_at is null order by r.submitted_at desc limit 100
  ) r),'[]'::jsonb);
end $$;

revoke all on function public.hub_student_remember(text,boolean),public.hub_family_reset_student_pin(text,text),
public.hub_request_student_pin(uuid,text),public.hub_teacher_pin_requests(uuid) from public, anon, authenticated;
grant execute on function public.hub_student_remember(text,boolean),public.hub_family_reset_student_pin(text,text),
public.hub_request_student_pin(uuid,text) to anon, authenticated;
grant execute on function public.hub_teacher_pin_requests(uuid) to authenticated;
