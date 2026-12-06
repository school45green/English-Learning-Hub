alter table public.parent_messages
  add column sender text not null default 'family' check(sender in ('family','teacher')),
  add column teacher_seen_at timestamptz,
  add column family_seen_at timestamptz,
  add column archived_at timestamptz,
  add column replied_at timestamptz,
  add column request_id uuid unique;
alter table public.parent_messages enable row level security;
drop policy if exists "staff read messages" on public.parent_messages;
revoke all on public.parent_messages from anon;
create index parent_mail_student_recent on public.parent_messages(student_id,created_at desc);
create index parent_mail_unread on public.parent_messages(created_at desc)
  where sender='family' and teacher_seen_at is null and archived_at is null;

create function hub_internal.parent_reply_notification()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.sender='family' and nullif(btrim(new.teacher_reply),'') is not null
    and new.teacher_reply is distinct from old.teacher_reply then
    new.replied_at:=now();
    new.teacher_seen_at:=coalesce(new.teacher_seen_at,now());
    new.family_seen_at:=null;
  end if;
  return new;
end $$;
revoke all on function hub_internal.parent_reply_notification() from public, anon, authenticated;
create trigger hub_parent_reply_notification before update of teacher_reply on public.parent_messages
for each row execute function hub_internal.parent_reply_notification();

create function hub_internal.family_mail_identity(p_token text,p_invite text,p_pin text)
returns uuid language plpgsql set search_path='' as $$
declare pupil uuid;
begin
  if p_token is not null then
    if p_token !~ '^[0-9a-f]{64}$' then return null;end if;
    select f.student_id into pupil
    from hub_internal.family_pin_sessions f
    join hub_internal.student_codes c on c.student_id=f.student_id and c.invite_hash=f.credential_hash and c.expires_at>now()
    join public.students s on s.id=f.student_id and s.active
    join public.school_classes cl on cl.id=s.class_id and cl.archived_at is null
    where f.token_hash=extensions.digest(p_token,'sha256') and f.expires_at>now();
  elsif p_invite is not null and hub_internal.hub_family(p_invite,p_pin,null) is not null then
    select a.student_id into pupil from public.parent_access a
    join public.students s on s.id=a.student_id and s.active
    join public.school_classes cl on cl.id=s.class_id and cl.archived_at is null
    where a.invite_hash=extensions.digest(p_invite,'sha256') and a.revoked_at is null and a.expires_at>now();
  end if;
  return pupil;
end $$;
revoke all on function hub_internal.family_mail_identity(text,text,text) from public, anon, authenticated;

create function public.hub_family_mail(p_action text,p_data jsonb default '{}',p_token text default null,
  p_invite text default null,p_pin text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  staff boolean:=p_token is null and p_invite is null and hub_internal.learning_teacher();
  pupil uuid;
  body text:=btrim(p_data->>'body');
  search_text text:=lower(left(btrim(coalesce(p_data->>'search','')),100));
  audience text;
  target uuid;
  item uuid;
  page_no integer:=greatest(0,least(1000,coalesce((p_data->>'page')::integer,0)));
  mailbox jsonb;
begin
  if not staff then
    pupil:=hub_internal.family_mail_identity(p_token,p_invite,p_pin);
    if pupil is null then return null;end if;
    if p_action='status' then
      return jsonb_build_object('unread',(select count(*) from public.parent_messages m
        where m.student_id=pupil and m.family_seen_at is null and (m.sender='teacher' or m.replied_at is not null)));
    elsif p_action='inbox' then
      with recent as (
        select id,sender,message,teacher_reply,created_at,replied_at
        from public.parent_messages where student_id=pupil
        order by greatest(created_at,replied_at) desc,id desc offset page_no*25 limit 26
      ), seen as (
        update public.parent_messages set family_seen_at=now()
        where student_id=pupil and family_seen_at is null and (sender='teacher' or replied_at is not null)
          and id in(select id from recent)
      )
      select coalesce(jsonb_agg(to_jsonb(x) order by greatest(x.created_at,x.replied_at) desc,id desc),'[]') into mailbox from recent x;
      return mailbox;
    elsif p_action is distinct from 'send' then raise insufficient_privilege;
    end if;
    item:=(p_data->>'request_id')::uuid;
    if item is null or coalesce(length(body),0) not between 1 and 1000
    then raise exception 'اكتبي رسالة من حرف واحد إلى 1000 حرف.';end if;
    perform pg_advisory_xact_lock(hashtextextended('parent-mail:'||pupil::text,0));
    if exists(select 1 from public.parent_messages where student_id=pupil and request_id=item) then return 'true';end if;
    if (select count(*) from public.parent_messages where student_id=pupil and sender='family' and created_at>now()-interval '1 hour')>=10
    then raise exception 'بلغتِ الحد المؤقت للرسائل. أعيدي المحاولة لاحقًا.';end if;
    insert into public.parent_messages(student_id,message,request_id) values(pupil,body,item);
    return 'true';
  end if;

  if p_action='status' then
    return jsonb_build_object('unread',(select count(*) from public.parent_messages
      where sender='family' and teacher_seen_at is null and archived_at is null));
  elsif p_action='teacher_inbox' then
    return jsonb_build_object(
      'classes',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) order by c.name),'[]')
        from public.hub_login_classes() c),
      'students',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.full_name,'class_name',c.name) order by s.full_name),'[]')
        from public.students s join public.hub_login_classes() c on c.id=s.class_id where s.active),
      'messages',(select coalesce(jsonb_agg(to_jsonb(x) order by created_at desc,id desc),'[]') from (
        select m.id,m.sender,m.message,m.teacher_reply,m.created_at,m.archived_at,m.teacher_seen_at,
          s.full_name,c.name class_name,s.active and c.archived_at is null as available
        from public.parent_messages m join public.students s on s.id=m.student_id
        join public.school_classes c on c.id=s.class_id
        where (m.archived_at is not null)=coalesce((p_data->>'archived')::boolean,false)
          and (nullif(p_data->>'class','') is null or s.class_id=(nullif(p_data->>'class',''))::uuid)
          and (search_text='' or strpos(lower(s.full_name||' '||c.name||' '||m.message||' '||coalesce(m.teacher_reply,'')),search_text)>0)
        order by m.created_at desc,m.id desc offset page_no*25 limit 26) x));
  end if;

  item:=(p_data->>'id')::uuid;
  if p_action='mark_read' then
    update public.parent_messages set teacher_seen_at=coalesce(teacher_seen_at,now()) where id=item and sender='family';
  elsif p_action='archive' then
    update public.parent_messages set archived_at=now(),teacher_seen_at=coalesce(teacher_seen_at,now()) where id=item;
  elsif p_action='restore' then
    update public.parent_messages set archived_at=null where id=item;
  elsif p_action in ('reply','announce') then
    if coalesce(length(body),0) not between 1 and 1000 then raise exception 'اكتبي رسالة من حرف واحد إلى 1000 حرف.';end if;
    if p_action='reply' then
      update public.parent_messages set teacher_reply=body where id=item and sender='family'
        and exists(select 1 from public.students s join public.school_classes c on c.id=s.class_id
          where s.id=parent_messages.student_id and s.active and c.archived_at is null);
      if not found then raise exception 'هذه الرسالة غير متاحة للرد.';end if;
    else
      audience:=p_data->>'audience';
      target:=(nullif(p_data->>'target',''))::uuid;
      if coalesce(audience,'') not in ('student','class','all')
      then raise exception 'اختاري الأسرة أو الفصل.';end if;
      insert into public.parent_messages(student_id,message,sender,teacher_seen_at)
      select s.id,body,'teacher',now() from public.students s join public.hub_login_classes() c on c.id=s.class_id
      where s.active and (audience='all' or (audience='class' and s.class_id=target) or (audience='student' and s.id=target));
      if not found then raise exception 'لا توجد أسر نشطة للاختيار المحدد.';end if;
    end if;
  else raise insufficient_privilege;
  end if;
  return 'true';
end $$;
revoke all on function public.hub_family_mail(text,jsonb,text,text,text) from public, anon, authenticated;
grant execute on function public.hub_family_mail(text,jsonb,text,text,text) to anon, authenticated;
