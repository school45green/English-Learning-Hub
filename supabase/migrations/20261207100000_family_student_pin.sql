CREATE FUNCTION hub_internal.verify_student_pin(p_class uuid, p_name text, p_pin text)
 RETURNS hub_internal.student_codes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cred hub_internal.student_codes%rowtype;
  limits hub_internal.student_class_login_limits%rowtype;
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

  return cred;
end $function$;
revoke all on function hub_internal.verify_student_pin(uuid,text,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.hub_student_sign_in(p_class uuid, p_name text, p_pin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cred hub_internal.student_codes%rowtype; token text;
begin
  cred:=hub_internal.verify_student_pin(p_class,p_name,p_pin);
  if cred.student_id is null then return null; end if;
  token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into hub_internal.student_sessions(student_id,token_hash,credential_hash,expires_at)
  values(cred.student_id,extensions.digest(token,'sha256'),cred.invite_hash,now()+interval '2 hours')
  on conflict(student_id) do update set token_hash=excluded.token_hash,
    credential_hash=excluded.credential_hash,expires_at=excluded.expires_at,remembered=false;
  return jsonb_build_object('token',token,'dashboard',hub_internal.student_dashboard(cred.student_id));
end $function$;

create function hub_internal.family_read_report(p_student uuid)
returns jsonb language plpgsql stable set search_path='' as $function$
begin
  return jsonb_build_object(
    'student',(select jsonb_build_object('name',s.full_name,'class_name',c.name,'grade_level',c.grade_level,'course',c.course) from public.students s join public.school_classes c on c.id=s.class_id where s.id=p_student),
    'activities',(
      select coalesce(jsonb_agg(x order by x.unit_no nulls last,x.title),'[]')
      from (
        select a.title,a.unit_no,a.skill,a.kind,
          exists(select 1 from public.submissions s where s.student_id=p_student and s.activity_id=a.id) as submitted
        from public.activities a
        where a.published and hub_internal.activity_assigned(p_student,a.id)
        order by a.unit_no nulls last,a.title limit 250
      ) x
    ),
    'plans',(
      select coalesce(jsonb_agg(x order by x.due_on nulls last,x.title),'[]')
      from (
        select p.title,p.kind,p.unit_no,p.skill,p.instructions,p.due_on,p.completed
        from public.hub_plans p where p.student_id=p_student
        order by p.due_on nulls last,p.title limit 100
      ) x
    ),
    'results',(select coalesce(jsonb_agg(x order by x.submitted_at desc),'[]') from (
      select a.title,s.score,a.max_score,s.submitted_at from public.submissions s join public.activities a on a.id=s.activity_id
      where s.student_id=p_student and s.status in ('reviewed','returned') and s.score is not null order by s.submitted_at desc limit 100) x),
    'honors',(select coalesce(jsonb_agg(x order by x.week_start desc),'[]') from (
      select title,week_start from public.honors where student_id=p_student and archived_at is null order by week_start desc limit 50) x));
end $function$;
revoke all on function hub_internal.family_read_report(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION hub_internal.hub_family(p_invite text, p_pin text, p_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_access public.parent_access%rowtype;
begin
  if p_invite is null or p_invite !~ '^[0-9a-f]{48}$' or p_pin is null or p_pin !~ '^[0-9]{4}$' then return null; end if;
  select * into v_access from public.parent_access
  where invite_hash=extensions.digest(p_invite,'sha256') and revoked_at is null and expires_at>now()
    and exists(select 1 from public.students s where s.id=student_id and s.active)
  for update;
  if not found then return null; end if;
  if v_access.failed_since is null or v_access.failed_since <= now()-interval '30 minutes' then
    v_access.failed_attempts:=0;
    v_access.failed_since:=now();
  end if;
  if v_access.failed_attempts>=5 then return null; end if;
  if extensions.crypt(p_pin,v_access.code_hash) is distinct from v_access.code_hash then
    update public.parent_access set failed_attempts=v_access.failed_attempts+1,failed_since=v_access.failed_since
    where student_id=v_access.student_id;
    return null;
  end if;
  if p_message is not null then
    if length(btrim(p_message)) not between 1 and 1000 then raise exception 'Invalid message length'; end if;
    if (select count(*) from public.parent_messages where student_id=v_access.student_id and created_at>now()-interval '1 hour')>=10
      then raise exception 'Message limit reached'; end if;
    insert into public.parent_messages(student_id,message) values(v_access.student_id,btrim(p_message));
  end if;
  return hub_internal.family_read_report(v_access.student_id)||jsonb_build_object(
    'messages',(select coalesce(jsonb_agg(x order by x.created_at desc),'[]') from (
      select message,teacher_reply,created_at from public.parent_messages
      where student_id=v_access.student_id order by created_at desc limit 50) x));
end $function$;

create table hub_internal.family_pin_sessions (
  student_id uuid primary key references public.students(id),
  token_hash bytea not null unique,
  credential_hash bytea not null,
  expires_at timestamptz not null
);
alter table hub_internal.family_pin_sessions enable row level security;
revoke all on hub_internal.family_pin_sessions from public, anon, authenticated;

create function hub_internal.family_pin_report(p_student uuid)
returns jsonb language sql stable set search_path='' as $$
  select hub_internal.family_read_report(p_student)||jsonb_build_object(
    'fluency',hub_internal.fluency_progress(p_student),
    'workbook',hub_internal.workbook_report(p_student),
    'official_results',(select coalesce(jsonb_agg(
      jsonb_build_object('title',e.title,'score',a.score,'max_score',hub_internal.official_exam_total(a.questions),
                         'submitted_at',a.submitted_at) order by a.submitted_at desc),'[]')
      from hub_internal.official_exam_attempts a join hub_internal.official_exams e on e.id=a.exam_id
      where a.student_id=p_student and e.published and e.closes_at<=now() and a.submitted_at is not null)
  )
$$;
revoke all on function hub_internal.family_pin_report(uuid) from public, anon, authenticated;

create function public.hub_family_student_sign_in(p_class uuid,p_name text,p_pin text,p_remember boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cred hub_internal.student_codes%rowtype; token text;
begin
  cred:=hub_internal.verify_student_pin(p_class,p_name,p_pin);
  if cred.student_id is null then return null;end if;
  token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into hub_internal.family_pin_sessions(student_id,token_hash,credential_hash,expires_at)
  values(cred.student_id,extensions.digest(token,'sha256'),cred.invite_hash,
    least(cred.expires_at,now()+case when p_remember then interval '7 days' else interval '2 hours' end))
  on conflict(student_id) do update set token_hash=excluded.token_hash,credential_hash=excluded.credential_hash,
    expires_at=excluded.expires_at;
  return jsonb_build_object('token',token,'data',hub_internal.family_pin_report(cred.student_id));
end $$;

create function public.hub_family_student_session(p_token text,p_logout boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare pupil uuid; token_hash_value bytea;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null;end if;
  token_hash_value:=extensions.digest(p_token,'sha256');
  if p_logout then
    delete from hub_internal.family_pin_sessions where token_hash=token_hash_value;
    return null;
  end if;
  select f.student_id into pupil
  from hub_internal.family_pin_sessions f
  join hub_internal.student_codes c on c.student_id=f.student_id and c.invite_hash=f.credential_hash and c.expires_at>now()
  join public.students s on s.id=f.student_id and s.active
  join public.school_classes cl on cl.id=s.class_id and cl.archived_at is null
  where f.token_hash=token_hash_value and f.expires_at>now();
  if pupil is null then return null;end if;
  return hub_internal.family_pin_report(pupil);
end $$;
revoke all on function public.hub_family_student_sign_in(uuid,text,text,boolean),public.hub_family_student_session(text,boolean) from public, anon, authenticated;
grant execute on function public.hub_family_student_sign_in(uuid,text,text,boolean),public.hub_family_student_session(text,boolean) to anon, authenticated;
