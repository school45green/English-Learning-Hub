-- A null duration means manual submission only. The cron query skips null deadlines.
alter table hub_internal.official_exams alter column duration_minutes drop not null;
alter table hub_internal.official_exams
  add column manually_closed boolean not null default false;
alter table hub_internal.official_exams drop constraint official_exams_check;
alter table hub_internal.official_exams add constraint official_exam_schedule_valid
  check (not published or (opens_at is not null and
    (closes_at is null and duration_minutes is null or closes_at>opens_at)
    and (duration_minutes is null or closes_at is not null)));
alter table hub_internal.official_exam_attempts alter column deadline drop not null;

create or replace function public.hub_official_exam(p_action text,p_exam text default null,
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
  general_open boolean;
  can_start boolean;
  can_continue boolean;
  scoped_classes uuid[];
  selected_course text;
  fresh_id text;
  question_count integer;
begin
  if not staff then
    pupil:=hub_internal.learning_student(p_token);
    if pupil is null then raise insufficient_privilege; end if;
  end if;
  if staff and p_action='create_options' then
    return (select coalesce(jsonb_agg(to_jsonb(c) order by c.name),'[]')
      from public.hub_login_classes() c);
  end if;
  if staff and p_action='create' then
    select array_agg(distinct value::uuid) into scoped_classes
      from jsonb_array_elements_text(p_data->'classes');
    question_count:=(p_data->>'question_count')::integer;
    duration:=(p_data->>'duration_minutes')::integer;
    select min(c.course) into selected_course from public.school_classes c
      join public.hub_login_classes() visible on visible.id=c.id where c.id=any(scoped_classes);
    if coalesce(cardinality(scoped_classes),0)=0
      or (select count(*) from public.school_classes c join public.hub_login_classes() visible on visible.id=c.id
          where c.id=any(scoped_classes) and c.course=selected_course)<>cardinality(scoped_classes)
      or coalesce(length(btrim(p_data->>'title')),0) not between 1 and 180
      or coalesce(length(btrim(p_data->>'units')),0)>180
      or coalesce(question_count,0) not between 1 and 30
      or (duration is not null and duration not between 1 and 180)
    then raise exception 'تحققي من العنوان وعدد الأسئلة والفصول التابعة للمقرر نفسه.';end if;
    fresh_id:=gen_random_uuid()::text;
    select jsonb_agg(jsonb_build_object('id','q'||n,'part','Question','unit',1,'prompt','',
      'points',1,'choices',jsonb_build_array('','','',''),'correct','') order by n)
    into v_questions from generate_series(1,question_count) n;
    insert into hub_internal.official_exams(id,title,course,units,questions,duration_minutes)
      values(fresh_id,btrim(p_data->>'title'),selected_course,coalesce(btrim(p_data->>'units'),''),v_questions,duration);
    insert into hub_internal.official_exam_classes(exam_id,class_id)
      select fresh_id,c from unnest(scoped_classes) c;
    return jsonb_build_object('id',fresh_id);
  end if;
  if p_action='list' then
    return (select coalesce(jsonb_agg(jsonb_build_object(
      'id',x.id,'title',x.title,'units',x.units,'course',x.course,
      'duration_minutes',x.duration_minutes,'max_score',hub_internal.official_exam_total(x.questions),
      'published',x.published,'manually_closed',x.manually_closed,'opens_at',x.opens_at,'closes_at',x.closes_at,'released',x.released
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
  general_open:=e.published and not e.released and not e.manually_closed and
    current_time_at>=e.opens_at and (e.closes_at is null or current_time_at<e.closes_at);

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
    if p_action in ('open_exam','close_exam') then
      if not e.published or e.released or e.duration_minutes is not null
         or (p_data->>'revision')::integer is distinct from e.revision
      then raise exception 'تغيّرت إعدادات الاختبار أو أن هذا الإجراء غير متاح.';end if;
      if p_action='close_exam' then
        update hub_internal.official_exams set manually_closed=true,revision=revision+1 where id=e.id;
        update hub_internal.official_exam_reopens set until_at=current_time_at
          where exam_id=e.id and until_at>current_time_at;
      else
        update hub_internal.official_exams set manually_closed=false,revision=revision+1,
          opens_at=least(e.opens_at,current_time_at),
          closes_at=case when e.closes_at>current_time_at then e.closes_at end where id=e.id;
      end if;
      return 'true';
    end if;
    if p_action='reopen' then
      pupil:=(p_data->>'student')::uuid;
      closing:=(p_data->>'until_at')::timestamptz;
      if not e.published or e.released or closing is null or closing<=current_time_at
         or not hub_internal.official_exam_scope(e.id,pupil) then raise exception 'تحققي من الطالبة وموعد الإغلاق وإتاحة إعادة الاختبار.'; end if;
      perform hub_internal.expire_official_exams();
      if not exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id and student_id=pupil)
         or (e.duration_minutes is not null and exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id and student_id=pupil and submitted_at is null))
      then raise exception 'تُتاح محاولة إضافية بعد تسليم المحاولة السابقة.'; end if;
      insert into hub_internal.official_exam_reopens(exam_id,student_id,until_at)
      values(e.id,pupil,closing) on conflict (exam_id,student_id)
      do update set until_at=excluded.until_at,consumed_at=null;
      return 'true';
    end if;
    if p_action='release' then
      perform hub_internal.expire_official_exams();
      if not e.published or (not e.manually_closed and (e.closes_at is null or e.closes_at>current_time_at))
        or (e.duration_minutes is not null and exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id and submitted_at is null))
        or exists(select 1 from hub_internal.official_exam_reopens r where r.exam_id=e.id and r.until_at>current_time_at
          and (r.consumed_at is null or exists(select 1 from hub_internal.official_exam_attempts s
            where s.exam_id=e.id and s.student_id=r.student_id and s.submitted_at is null)))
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
    if p_action='publish' and duration is null then
      opening:=coalesce(opening,current_time_at);
    end if;
    if (duration is not null and (duration not between 1 and 180
       or ((opening is null)<>(closing is null))))
      or (closing is not null and opening is not null and closing<=opening)
      or ((p_action='publish' or e.published) and opening is null)
    then raise exception 'اضبطي مدة الاختبار ومواعيد الفتح والإغلاق.';end if;

    if exists(select 1 from hub_internal.official_exam_attempts where exam_id=e.id) then
      v_questions:=e.questions;
      opening:=e.opens_at;
      if duration is not null and e.duration_minutes is null then
        raise exception 'لا يمكن إضافة مؤقت بعد بدء المحاولات دون مدة محددة.';
      end if;
      if closing is distinct from e.closes_at and exists(
        select 1 from hub_internal.official_exam_attempts
        where exam_id=e.id and submitted_at is null and deadline>closing and deadline>current_time_at
      ) then raise exception 'موعد الإغلاق يسبق نهاية محاولة جارية.'; end if;
    else
      v_questions:=p_data->'questions';
      if jsonb_typeof(v_questions) is distinct from 'array' then raise exception 'صيغة الأسئلة غير صالحة.';end if;
      if jsonb_array_length(v_questions)<>jsonb_array_length(e.questions)
        or (select count(distinct value->>'id') from jsonb_array_elements(v_questions))<>jsonb_array_length(e.questions)
      then raise exception 'عدد الأسئلة أو ترقيمها غير صالح.';end if;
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
    if e.id='mg3-units-2-3-english-test' and
      (jsonb_array_length(v_questions)<>15 or hub_internal.official_exam_total(v_questions)<>15)
    then raise exception 'هذا الاختبار يتكوّن من 15 سؤالًا ودرجته 15.';end if;
    if duration is null and e.duration_minutes is not null then
      update hub_internal.official_exam_attempts set deadline=null where exam_id=e.id and submitted_at is null;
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
  general_open:=not e.released and not e.manually_closed and current_time_at>=e.opens_at
    and (e.closes_at is null or current_time_at<e.closes_at);
  select * into reopening from hub_internal.official_exam_reopens
    where exam_id=e.id and student_id=pupil and until_at>current_time_at;
  using_extra:=a.id is not null and a.submitted_at is not null
    and reopening.until_at is not null and reopening.consumed_at is null;
  can_start:=not e.released and ((a.id is null and general_open) or using_extra);
  can_continue:=a.id is not null and a.submitted_at is null and not e.released
    and (a.deadline is not null or general_open or reopening.until_at is not null);
  next_deadline:=case when e.duration_minutes is not null and can_start then
    least(case when using_extra then reopening.until_at else e.closes_at end,
          current_time_at+make_interval(mins=>e.duration_minutes)) end;

  if p_action='start' and can_start then
    select jsonb_agg((item-'choices')||jsonb_build_object('choices',(
      select jsonb_agg(opt order by random()) from jsonb_array_elements(item->'choices') opt
    )) order by random()) into v_questions
    from jsonb_array_elements(e.questions) item;
    insert into hub_internal.official_exam_attempts(exam_id,student_id,attempt,started_at,deadline,questions)
    values(e.id,pupil,coalesce(a.attempt,0)+1,current_time_at,
      next_deadline,v_questions)
    returning * into a;
    if using_extra then
      update hub_internal.official_exam_reopens set consumed_at=current_time_at
      where exam_id=e.id and student_id=pupil;
    end if;
    can_start:=false;
    can_continue:=true;
  elsif p_action in ('save_answers','submit') then
    if a.id is null or a.id is distinct from (p_data->>'attempt_id')::uuid then raise insufficient_privilege;end if;
    if a.submitted_at is null then
      if not can_continue then raise exception 'الاختبار مغلق. إجاباتكِ المحفوظة باقية.';end if;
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
        can_continue:=false;
        if e.duration_minutes is null then
          update hub_internal.official_exam_reopens set consumed_at=coalesce(consumed_at,current_time_at)
            where exam_id=e.id and student_id=pupil;
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'server_now',clock_timestamp(),'opens_at',e.opens_at,'closes_at',e.closes_at,
    'can_start',can_start,'can_continue',can_continue,'attempt_id',a.id,
    'duration_minutes',e.duration_minutes,'attempt',a.attempt,'deadline',a.deadline,
    'max_score',hub_internal.official_exam_total(coalesce(a.questions,e.questions)),
    'revision',a.revision,'submitted_at',a.submitted_at,'timed_out',a.timed_out,
    'score',case when a.submitted_at is not null and (e.manually_closed or current_time_at>=e.closes_at) then a.score end,
    'answers',case when can_continue or e.released then a.answers end,
    'questions',case when e.released and a.submitted_at is not null then a.questions
      when can_continue then (select jsonb_agg(item-'correct' order by position)
        from jsonb_array_elements(a.questions) with ordinality as q(item,position)) end);
end $$;

CREATE OR REPLACE FUNCTION hub_internal.family_pin_report(p_student uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select hub_internal.family_read_report(p_student)||jsonb_build_object(
    'fluency',hub_internal.fluency_progress(p_student),
    'workbook',hub_internal.workbook_report(p_student),
    'official_results',(select coalesce(jsonb_agg(
      jsonb_build_object('title',e.title,'score',a.score,'max_score',hub_internal.official_exam_total(a.questions),
                         'submitted_at',a.submitted_at) order by a.submitted_at desc),'[]')
      from hub_internal.official_exam_attempts a join hub_internal.official_exams e on e.id=a.exam_id
      where a.student_id=p_student and e.published and (e.manually_closed or e.closes_at<=now()) and a.submitted_at is not null)
  )
$function$;

update hub_internal.official_exams set duration_minutes=null,revision=revision+1
where id='mg3-units-2-3-english-test' and duration_minutes is not null;
update hub_internal.official_exam_attempts set deadline=null
where exam_id='mg3-units-2-3-english-test' and submitted_at is null and deadline is not null;
