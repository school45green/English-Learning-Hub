-- Keep the issued PINs and bcrypt credentials. The private lookup contains
-- keyed fingerprints so a PIN can be found without comparing student names.
create table hub_internal.student_pin_lookup (
  student_id uuid primary key references hub_internal.student_codes(student_id) on delete cascade,
  class_id uuid not null references public.school_classes(id),
  pin_tag bytea not null,
  unique (class_id, pin_tag)
);

create table hub_internal.student_class_login_limits (
  class_id uuid primary key references public.school_classes(id) on delete cascade,
  window_start timestamptz not null,
  failures integer not null default 0,
  source_failures jsonb not null default '{}'
);

alter table hub_internal.student_pin_lookup enable row level security;
alter table hub_internal.student_class_login_limits enable row level security;
revoke all on hub_internal.student_pin_lookup, hub_internal.student_class_login_limits from public, anon, authenticated;

select vault.create_secret(
  encode(extensions.gen_random_bytes(32),'hex'),
  'hub_student_pin_lookup_key',
  'Server-side key for student PIN fingerprints'
);

create function hub_internal.student_pin_key()
returns bytea
language sql stable set search_path = ''
as $$
  select decode(decrypted_secret,'hex')
  from vault.decrypted_secrets where name='hub_student_pin_lookup_key'
$$;
revoke all on function hub_internal.student_pin_key() from public, anon, authenticated;

insert into hub_internal.student_pin_lookup(student_id,class_id,pin_tag)
select s.id,s.class_id,
  extensions.hmac(convert_to('pin:'||(item.value->>'pin'),'UTF8'),hub_internal.student_pin_key(),'sha256')
from vault.decrypted_secrets v
join public.school_classes cl on v.name='hub_student_release:'||cl.id::text
cross join lateral jsonb_array_elements(v.decrypted_secret::jsonb) item
join public.students s on s.class_id=cl.id and s.active and s.full_name=item.value->>'name'
join hub_internal.student_codes c on c.student_id=s.id and c.expires_at>now()
where item.value->>'pin' ~ '^[0-9]{4}$'
  and extensions.crypt(item.value->>'pin',c.pin_hash)=c.pin_hash;

do $$
begin
  if exists (
    select 1 from hub_internal.student_codes c
    join public.students s on s.id=c.student_id
    left join hub_internal.student_pin_lookup l on l.student_id=s.id
    where s.active and c.expires_at>now() and l.student_id is null
  ) then
    raise exception 'Unable to index all active issued student PINs safely';
  end if;
end $$;

create function hub_internal.move_student_pin_lookup()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update hub_internal.student_pin_lookup set class_id=new.class_id where student_id=new.id;
  return new;
exception when unique_violation then
  raise exception 'رمز الطالبة مستخدم في الفصل المستهدف. أعيدي إصدار رمزها قبل نقلها.';
end $$;
revoke all on function hub_internal.move_student_pin_lookup() from public, anon, authenticated;

create trigger hub_move_student_pin_lookup
after update of class_id on public.students
for each row when (old.class_id is distinct from new.class_id)
execute function hub_internal.move_student_pin_lookup();

create or replace function public.hub_issue_student_code(p_student uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  token text:=encode(extensions.gen_random_bytes(24),'hex');
  pin text;
  bytes bytea;
  n integer;
  student_class uuid;
  tag bytea;
  secret_key bytea:=hub_internal.student_pin_key();
begin
  if not exists(select 1 from public.staff_roles where user_id=auth.uid() and role='teacher') then
    raise exception 'Forbidden';
  end if;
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
end $$;

create or replace function public.hub_student_sign_in(p_class uuid,p_name text,p_pin text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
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
    credential_hash=excluded.credential_hash,expires_at=excluded.expires_at;
  return jsonb_build_object('token',token,'dashboard',hub_internal.student_dashboard(cred.student_id));
end $$;
