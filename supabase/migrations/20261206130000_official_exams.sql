create table hub_internal.official_exams (
  id text primary key,
  title text not null,
  course text not null,
  units text not null,
  questions jsonb not null,
  duration_minutes integer not null check (duration_minutes between 1 and 180),
  opens_at timestamptz,
  closes_at timestamptz,
  published boolean not null default false,
  released boolean not null default false,
  revision integer not null default 1,
  check (not published or (opens_at is not null and closes_at>opens_at)),
  check (not released or published)
);
create table hub_internal.official_exam_classes (
  exam_id text not null references hub_internal.official_exams(id),
  class_id uuid not null references public.school_classes(id),
  primary key (exam_id,class_id)
);
create table hub_internal.official_exam_attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id text not null references hub_internal.official_exams(id),
  student_id uuid not null references public.students(id),
  attempt integer not null,
  started_at timestamptz not null,
  deadline timestamptz not null,
  questions jsonb not null,
  answers jsonb not null default '{}',
  revision integer not null default 0,
  submitted_at timestamptz,
  score integer,
  timed_out boolean not null default false,
  unique (exam_id,student_id,attempt)
);
create unique index official_exam_one_active
  on hub_internal.official_exam_attempts(exam_id,student_id) where submitted_at is null;
create index official_exam_due on hub_internal.official_exam_attempts(deadline)
  where submitted_at is null;
create table hub_internal.official_exam_reopens (
  exam_id text not null references hub_internal.official_exams(id),
  student_id uuid not null references public.students(id),
  until_at timestamptz not null,
  consumed_at timestamptz,
  primary key (exam_id,student_id)
);
alter table hub_internal.official_exams enable row level security;
alter table hub_internal.official_exam_classes enable row level security;
alter table hub_internal.official_exam_attempts enable row level security;
alter table hub_internal.official_exam_reopens enable row level security;
revoke all on hub_internal.official_exams,hub_internal.official_exam_classes,
  hub_internal.official_exam_attempts,hub_internal.official_exam_reopens from public, anon, authenticated;

create function hub_internal.official_exam_scope(p_exam text,p_student uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from hub_internal.official_exam_classes t
    join public.students s on s.class_id=t.class_id and s.active
    join public.school_classes c on c.id=t.class_id and c.archived_at is null
    where t.exam_id=p_exam and s.id=p_student)
$$;

create function hub_internal.official_exam_total(p_questions jsonb)
returns integer language sql immutable set search_path='' as $$
  select coalesce(sum((q->>'points')::integer),0)::integer from jsonb_array_elements(p_questions) q
$$;

create function hub_internal.finish_official_exam(p_attempt uuid,p_timeout boolean)
returns void language sql set search_path='' as $$
  update hub_internal.official_exam_attempts a
  set submitted_at=case when p_timeout then a.deadline else clock_timestamp() end,
      timed_out=p_timeout,
      score=(select coalesce(sum((q->>'points')::integer) filter (
        where a.answers->>(q->>'id')=q->>'correct'),0)::integer from jsonb_array_elements(a.questions) q)
  where a.id=p_attempt and a.submitted_at is null
$$;

create function hub_internal.expire_official_exams()
returns void language plpgsql set search_path='' as $$
declare item uuid;
begin
  for item in select id from hub_internal.official_exam_attempts
    where submitted_at is null and deadline<=clock_timestamp() order by deadline
    limit 500 for update skip locked
  loop
    perform hub_internal.finish_official_exam(item,true);
  end loop;
end $$;

create function hub_internal.official_exam_report(p_exam text)
returns jsonb language sql stable set search_path='' as $$
  with pupils as (
    select s.id,s.full_name,c.name as class_name
    from hub_internal.official_exam_classes t
    join public.students s on s.class_id=t.class_id and s.active
    join public.school_classes c on c.id=t.class_id and c.archived_at is null
    where t.exam_id=p_exam
  ), pupil_results as (
    select s.id,s.full_name,s.class_name,
      coalesce(a.attempt,0) as attempt,a.started_at,a.submitted_at,a.score,a.timed_out,
      case when a.id is null then 'not_started' when a.submitted_at is null then 'started' else 'submitted' end as status,
      (select coalesce(jsonb_agg(jsonb_build_object('attempt',h.attempt,'score',h.score,'submitted_at',h.submitted_at)
        order by h.attempt),'[]') from hub_internal.official_exam_attempts h where h.exam_id=p_exam and h.student_id=s.id) as history
    from pupils s
    left join lateral (select * from hub_internal.official_exam_attempts h
      where h.exam_id=p_exam and h.student_id=s.id order by h.attempt desc limit 1) a on true
  ), latest_results as (
    select distinct on (a.student_id) a.* from hub_internal.official_exam_attempts a
    join pupils s on s.id=a.student_id where a.exam_id=p_exam and a.submitted_at is not null
    order by a.student_id,a.attempt desc
  )
  select jsonb_build_object(
    'roster',(select coalesce(jsonb_agg(to_jsonb(r) order by class_name,full_name),'[]') from pupil_results r),
    'stats',(select jsonb_build_object('average',round(avg(score),2),'high',max(score),'low',min(score),
      'graded',count(*),'pass_pct',round(100.0*count(*) filter (
        where score*2>=hub_internal.official_exam_total(questions))/nullif(count(*),0),1)) from latest_results),
    'analysis',(select jsonb_agg(jsonb_build_object('id',q->>'id','prompt',q->>'prompt',
      'blank',(select count(*) from latest_results a where a.answers->>(q->>'id') is null),
      'correct_count',(select count(*) from latest_results a where a.answers->>(q->>'id')=q->>'correct'),
      'choices',(select jsonb_agg(jsonb_build_object('choice',choice,
        'count',(select count(*) from latest_results a where a.answers->>(q->>'id')=choice)))
        from jsonb_array_elements_text(q->'choices') choice)))
      from hub_internal.official_exams e, jsonb_array_elements(e.questions) q where e.id=p_exam)
  )
$$;

create function public.hub_official_exam(p_action text,p_exam text default null,
  p_data jsonb default '{}'::jsonb,p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  staff boolean:=p_token is null and hub_internal.learning_teacher();
  pupil uuid;
  e hub_internal.official_exams%rowtype;
  a hub_internal.official_exam_attempts%rowtype;
  reopening hub_internal.official_exam_reopens%rowtype;
  opening timestamptz;
  closing timestamptz;
  current_time_at timestamptz;
  v_questions jsonb;
  v_answers jsonb;
  q jsonb;
  duration integer;
  requested_revision integer;
  next_deadline timestamptz;
  using_extra boolean;
begin
  if not staff then
    pupil:=hub_internal.learning_student(p_token);
    if pupil is null then raise insufficient_privilege; end if;
  end if;
  if p_action='list' then
    return (select coalesce(jsonb_agg(jsonb_build_object(
      'id',x.id,'title',x.title,'units',x.units,'course',x.course,
      'duration_minutes',x.duration_minutes,'max_score',hub_internal.official_exam_total(x.questions),
      'published',x.published,'opens_at',x.opens_at,'closes_at',x.closes_at,'released',x.released
    ) order by x.title),'[]') from hub_internal.official_exams x
    where staff or (x.published and hub_internal.official_exam_scope(x.id,pupil)));
  end if;
  -- Compare-and-set on pupil data, while coordinating schedule and key release
  -- with all attempts for the same exam. Locks do not span browser requests.
  if staff then
    select * into e from hub_internal.official_exams where id=p_exam for update;
  else
    select * into e from hub_internal.official_exams where id=p_exam and published
      and hub_internal.official_exam_scope(id,pupil) for share;
  end if;
  if e.id is null then raise insufficient_privilege; end if;
  current_time_at:=clock_timestamp();

  if staff then
    if p_action='teacher' then
      perform hub_internal.expire_official_exams();
      return to_jsonb(e)||jsonb_build_object(
        'max_score',hub_internal.official_exam_total(e.questions),
        'locked',exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id),
        'classes',(select coalesce(jsonb_agg(c.name order by c.name),'[]')
          from hub_internal.official_exam_classes t join public.school_classes c on c.id=t.class_id where t.exam_id=e.id),
        'report',hub_internal.official_exam_report(e.id));
    end if;
    if p_action='reopen' then
      pupil:=(p_data->>'student')::uuid;
      closing:=(p_data->>'until_at')::timestamptz;
      if not e.published or e.released or closing is null or closing<=current_time_at
         or not hub_internal.official_exam_scope(e.id,pupil) then raise exception 'تحققي من الطالبة وموعد الإغلاق وإتاحة إعادة الاختبار.'; end if;
      perform hub_internal.expire_official_exams();
      if not exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id and student_id=pupil)
         or exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id and student_id=pupil and submitted_at is null)
      then raise exception 'تُتاح محاولة إضافية بعد تسليم المحاولة السابقة.'; end if;
      insert into hub_internal.official_exam_reopens(exam_id,student_id,until_at)
      values(e.id,pupil,closing) on conflict (exam_id,student_id)
      do update set until_at=excluded.until_at,consumed_at=null;
      return 'true';
    end if;
    if p_action='release' then
      perform hub_internal.expire_official_exams();
      if not e.published or e.closes_at>current_time_at
        or exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id and submitted_at is null)
        or exists(select 1 from hub_internal.official_exam_reopens where exam_id=e.id and consumed_at is null and until_at>current_time_at)
      then raise exception 'أغلقي الاختبار والمحاولات الإضافية قبل إتاحة نموذج الإجابة.'; end if;
      update hub_internal.official_exams set released=true,revision=revision+1 where id=e.id;
      return 'true';
    end if;
    if p_action not in ('save','publish') or e.released
       or (p_data->>'revision')::integer is distinct from e.revision
    then raise exception 'تغيّر الاختبار أو أُتيح نموذجه. أعيدي فتحه.'; end if;
    opening:=(p_data->>'opens_at')::timestamptz;
    closing:=(p_data->>'closes_at')::timestamptz;
    duration:=(p_data->>'duration_minutes')::integer;
    if duration is null or duration not between 1 and 180
      or ((opening is null)<>(closing is null)) or (opening is not null and closing<=opening)
      or ((p_action='publish' or e.published) and opening is null)
    then raise exception 'اضبطي مدة الاختبار وموعدي الفتح والإغلاق.'; end if;

    if exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id) then
      v_questions:=e.questions;
      opening:=e.opens_at;
      if closing is distinct from e.closes_at and exists(
        select 1 from hub_internal.official_exam_attempts
        where exam_id=e.id and submitted_at is null and deadline>closing and deadline>current_time_at
      ) then raise exception 'موعد الإغلاق يسبق نهاية محاولة جارية.'; end if;
    else
      v_questions:=p_data->'questions';
      if jsonb_typeof(v_questions) is distinct from 'array' then raise exception 'صيغة الأسئلة غير صالحة.';end if;
      if jsonb_array_length(v_questions)<>15
        or (select count(distinct value->>'id') from jsonb_array_elements(v_questions))<>15
        or (select count(*) from jsonb_array_elements(v_questions) where value->>'part'='Vocabulary')<>5
        or (select count(*) from jsonb_array_elements(v_questions) where value->>'part'='Grammar')<>10
      then raise exception 'يلزم 15 سؤالًا، منها 5 مفردات و10 قواعد.';end if;
      for q in select value from jsonb_array_elements(v_questions) loop
        if coalesce(length(btrim(q->>'prompt')),0) not between 1 and 500
          or coalesce(q->>'id','') !~ '^[a-zA-Z0-9_-]{1,30}$'
          or coalesce(q->>'points','') !~ '^[1-9][0-9]?$'
          or jsonb_typeof(q->'choices') is distinct from 'array'
          or jsonb_typeof(q->'correct') is distinct from 'string'
        then raise exception 'راجعي نص السؤال والدرجة والخيارات.';end if;
        if jsonb_array_length(q->'choices')<>4
          or not(q->'choices' @> jsonb_build_array(q->'correct'))
          or exists(select 1 from jsonb_array_elements(q->'choices') x
            where jsonb_typeof(x)<>'string' or coalesce(length(btrim(x#>>'{}')),0) not between 1 and 200)
          or (select count(distinct x) from jsonb_array_elements(q->'choices') x)<>4
        then raise exception 'يجب أن يكون لكل سؤال أربعة خيارات مختلفة وإجابة صحيحة واحدة.';end if;
      end loop;
    end if;
    update hub_internal.official_exams set questions=v_questions,opens_at=opening,closes_at=closing,
      duration_minutes=duration,published=e.published or p_action='publish',revision=revision+1
    where id=e.id;
    return 'true';
  end if;

  if p_action not in ('view','start','save_answers','submit') then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended('official-exam:'||e.id||':'||pupil::text,0));
  select * into a from hub_internal.official_exam_attempts
    where exam_id=e.id and student_id=pupil order by attempt desc limit 1 for update;
  current_time_at:=clock_timestamp();
  if a.id is not null and a.submitted_at is null and current_time_at>=a.deadline then
    perform hub_internal.finish_official_exam(a.id,true);
    select * into a from hub_internal.official_exam_attempts where id=a.id;
  end if;
  select * into reopening from hub_internal.official_exam_reopens
    where exam_id=e.id and student_id=pupil and consumed_at is null and until_at>current_time_at;
  using_extra:=a.id is not null and a.submitted_at is not null and reopening.until_at is not null;
  if a.id is null and current_time_at>=e.opens_at and current_time_at<e.closes_at then
    next_deadline:=e.closes_at;
  elsif using_extra then
    next_deadline:=reopening.until_at;
  end if;

  if p_action='start' and next_deadline is not null and not e.released then
    select jsonb_agg((item-'choices')||jsonb_build_object('choices',(
      select jsonb_agg(opt order by random()) from jsonb_array_elements(item->'choices') opt
    )) order by random()) into v_questions
    from jsonb_array_elements(e.questions) item;
    insert into hub_internal.official_exam_attempts(exam_id,student_id,attempt,started_at,deadline,questions)
    values(e.id,pupil,coalesce(a.attempt,0)+1,current_time_at,
      least(next_deadline,current_time_at+make_interval(mins=>e.duration_minutes)),v_questions)
    returning * into a;
    if using_extra then
      update hub_internal.official_exam_reopens set consumed_at=current_time_at
      where exam_id=e.id and student_id=pupil;
    end if;
    next_deadline:=null;
  elsif p_action in ('save_answers','submit') then
    if a.id is null or a.id is distinct from (p_data->>'attempt_id')::uuid then raise insufficient_privilege;end if;
    if a.submitted_at is null then
      requested_revision:=(p_data->>'revision')::integer;
      if requested_revision is distinct from a.revision then raise exception 'الاختبار مفتوح في نافذة أخرى. أعيدي فتحه قبل المتابعة.';end if;
      v_answers:=p_data->'answers';
      if jsonb_typeof(v_answers) is distinct from 'object' then raise exception 'إجابات غير صالحة.';end if;
      if exists(select 1 from jsonb_each(v_answers) item
        where not exists(select 1 from jsonb_array_elements(a.questions) x
          where x->>'id'=item.key and x->'choices' @> jsonb_build_array(item.value)))
      then raise exception 'اختيار غير صالح.';end if;
      update hub_internal.official_exam_attempts set answers=v_answers,revision=revision+1
        where id=a.id returning * into a;
      if p_action='submit' then
        perform hub_internal.finish_official_exam(a.id,false);
        select * into a from hub_internal.official_exam_attempts where id=a.id;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'server_now',clock_timestamp(),'opens_at',e.opens_at,'closes_at',e.closes_at,
    'can_start',next_deadline is not null and not e.released,'attempt_id',a.id,
    'duration_minutes',e.duration_minutes,'attempt',a.attempt,'deadline',a.deadline,
    'max_score',hub_internal.official_exam_total(coalesce(a.questions,e.questions)),
    'revision',a.revision,'submitted_at',a.submitted_at,'timed_out',a.timed_out,
    'score',case when a.submitted_at is not null and current_time_at>=e.closes_at then a.score end,
    'answers',case when a.submitted_at is null or e.released then a.answers end,
    'questions',case when e.released and a.submitted_at is not null then a.questions
      when a.submitted_at is null then (select jsonb_agg(item-'correct' order by position)
        from jsonb_array_elements(a.questions) with ordinality as q(item,position)) end);
end $$;

revoke all on function hub_internal.official_exam_scope(text,uuid),
  hub_internal.official_exam_total(jsonb),hub_internal.finish_official_exam(uuid,boolean),
  hub_internal.expire_official_exams(),hub_internal.official_exam_report(text) from public, anon, authenticated;
revoke all on function public.hub_official_exam(text,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.hub_official_exam(text,text,jsonb,text) to anon, authenticated;
select cron.schedule('hub-official-exam-autosubmit','* * * * *','select hub_internal.expire_official_exams()');
