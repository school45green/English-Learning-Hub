create table hub_internal.journey_awards (
  student_id uuid not null references public.students(id) on delete cascade,
  milestone smallint not null check (milestone in (0,25,50,75,100)),
  earned_at timestamptz not null default now(),
  primary key (student_id,milestone)
);
alter table hub_internal.journey_awards enable row level security;
revoke all on hub_internal.journey_awards from public,anon,authenticated;

create table hub_internal.journey_mirror_targets (
  lesson_id text not null references hub_internal.mirror_lessons(id),
  class_id uuid not null references public.school_classes(id),
  required boolean not null default true,
  primary key(lesson_id,class_id)
);
alter table hub_internal.journey_mirror_targets enable row level security;
revoke all on hub_internal.journey_mirror_targets from public,anon,authenticated;

-- Optional classroom material enters these totals only through a required assignment.
create function hub_internal.journey_tasks(p_student uuid)
returns table(section text, ref text, title text, state text, actionable boolean, anchor text)
language sql stable set search_path='' as $$
  with pupil as (
    select s.id,s.class_id,c.course from public.students s
    join public.school_classes c on c.id=s.class_id
    where s.id=p_student and s.active and c.archived_at is null
  )
  select case when a.kind='remedial' then 'remedial' when a.kind in ('enrichment','listening','speaking','reading','writing') then 'enrichment'
    when a.kind in ('homework','project') then a.kind
    when coalesce(a.answer_key->>'format','')='exam' then 'exams' else 'practice' end,
    a.id::text,a.title,
    case when exists(select 1 from public.submissions x where x.student_id=p.id and x.activity_id=a.id and x.submitted_at is not null)
      then 'done' when exists(select 1 from hub_internal.activity_drafts d where d.student_id=p.id and d.activity_id=a.id and d.answers<>'{}')
      then 'working' else 'todo' end,a.published,'activity'
  from pupil p join public.activities a on
    (exists(select 1 from public.activity_targets t where t.class_id=p.class_id and t.activity_id=a.id)
    or exists(select 1 from public.activity_student_targets t where t.student_id=p.id and t.activity_id=a.id))
  where not a.quiz_removed and (a.published or a.quiz_closed)
    and coalesce(a.answer_key->>'optional','false')<>'true'
  union all
  select 'exams',e.id,e.title,
    case when exists(select 1 from hub_internal.official_exam_attempts a where a.student_id=p.id and a.exam_id=e.id and a.submitted_at is not null)
      then 'done' when exists(select 1 from hub_internal.official_exam_attempts a where a.student_id=p.id and a.exam_id=e.id)
      then 'working' else 'todo' end,
    (not e.manually_closed and not e.released and coalesce(e.opens_at<=now(),false) and (e.closes_at is null or e.closes_at>now()))
      or exists(select 1 from hub_internal.official_exam_reopens r where r.student_id=p.id and r.exam_id=e.id and r.until_at>now() and r.consumed_at is null),
    'exam'
  from pupil p join hub_internal.official_exam_classes t on t.class_id=p.class_id
  join hub_internal.official_exams e on e.id=t.exam_id where e.published
  union all
  select a.kind,a.id::text,a.title,
    case when a.completed or (
        exists(select 1 from hub_internal.plan_tasks t where t.plan_id=a.id)
        and not exists(select 1 from hub_internal.plan_tasks t where t.plan_id=a.id
          and not exists(select 1 from hub_internal.plan_answers x where x.task_id=t.id))
        ) then 'done'
      when exists(select 1 from hub_internal.plan_tasks t join hub_internal.plan_answers x on x.task_id=t.id where t.plan_id=a.id)
      then 'working' else 'todo' end,true,'plan'
  from pupil p join public.hub_plans a on a.student_id=p.id
  union all
  select 'remedial','unit1','Remedial Plan – Unit 1 · Big Changes',
    case when exists(select 1 from hub_internal.unit1_remedial_attempts x where x.pupil=p.id and x.phase='post' and x.submitted_at is not null)
      then 'done' when exists(select 1 from hub_internal.unit1_remedial_progress x where x.pupil=p.id)
      then 'working' else 'todo' end,a.state='published','unit1'
  from pupil p cross join hub_internal.unit1_remedial_plan a where a.state<>'draft'
    and (p.id=any(a.pupils) or p.class_id=any(a.classes)) and p.course='Mega Goal 1'
  union all
  select 'workbook',l.id,b.title||' · '||l.title,
    case when exists(select 1 from hub_internal.workbook_attempts a where a.student_id=p.id and a.lesson_id=l.id and a.completed_at is not null)
      then 'done' when exists(select 1 from hub_internal.workbook_attempts a where a.student_id=p.id and a.lesson_id=l.id)
      then 'working' else 'todo' end,l.published,b.id
  from pupil p join hub_internal.workbooks b on b.course=p.course
  join hub_internal.workbook_lessons l on l.workbook_id=b.id
  where hub_internal.workbook_scope(p.id,l.id) and
    (l.published or exists(select 1 from hub_internal.workbook_attempts a where a.student_id=p.id and a.lesson_id=l.id))
  union all
  select 'fluency',t.id::text,t.title,
    case when exists(select 1 from hub_internal.fluency_work w where w.student_id=p.id and w.task_id=t.id)
      then 'done' else 'todo' end,
    t.published and (t.due_at is null or t.due_at>=now()),t.skill
  from pupil p join hub_internal.fluency_targets x on x.student_id=p.id
  join hub_internal.fluency_tasks t on t.id=x.task_id
  where not t.archived and (t.published or exists(select 1 from hub_internal.fluency_work w where w.student_id=p.id and w.task_id=t.id))
  union all
  select 'mirror',l.id,l.title,
    case when exists(select 1 from hub_internal.mirror_votes v where v.student_id=p.id and v.lesson_id=l.id)
    then 'done' else 'todo' end,true,'mirror'
  from pupil p join hub_internal.journey_mirror_targets t on t.class_id=p.class_id and t.required
  join hub_internal.mirror_lessons l on l.id=t.lesson_id and l.course=p.course
$$;

create function hub_internal.journey_snapshot(p_student uuid,p_details boolean default true)
returns jsonb language sql stable set search_path='' as $$
  with tasks as materialized (select * from hub_internal.journey_tasks(p_student)),
  counts as (select count(*) total,count(*) filter(where state='done') done,
    count(*) filter(where state='working') working from tasks),
  sections as (select section,count(*) total,count(*) filter(where state='done') done from tasks group by section)
  select jsonb_build_object('total',total,'done',done,'working',working,'remaining',total-done,
    'percent',case when total>0 then done*100/total end,
    'sections',(select coalesce(jsonb_object_agg(section,jsonb_build_object('total',total,'done',done,'percent',done*100/total)),'{}') from sections),
    'tasks',case when p_details then (select coalesce(jsonb_agg(to_jsonb(t) order by t.section,t.title),'[]') from tasks t where state<>'done') end)
  from counts
$$;

create function hub_internal.journey_award(p_student uuid)
returns void language sql set search_path='' as $$
  insert into hub_internal.journey_awards(student_id,milestone)
  select p_student,m.level from
    (select count(*) total,count(*) filter(where state='done') done from hub_internal.journey_tasks(p_student)) c
  cross join (values (0),(25),(50),(75),(100)) m(level)
  where c.total>0 and c.done*100>=c.total*m.level
  on conflict(student_id,milestone) do nothing
$$;

create function hub_internal.journey_after_completion()
returns trigger language plpgsql security definer set search_path='' as $$
declare pupil uuid;
begin
  if tg_table_name='unit1_remedial_attempts' then pupil:=new.pupil;
  elsif tg_table_name='plan_answers' then
    select p.student_id into pupil from hub_internal.plan_tasks t join public.hub_plans p on p.id=t.plan_id where t.id=new.task_id;
  else pupil:=new.student_id; end if;
  perform hub_internal.journey_award(pupil);
  return new;
exception when others then
  -- The next authenticated refresh retries the award. Existing submissions must still succeed.
  raise warning 'Journey award deferred (SQLSTATE %)', sqlstate;
  return new;
end $$;
create trigger journey_submission after insert on public.submissions for each row execute function hub_internal.journey_after_completion();
create trigger journey_exam after update of submitted_at on hub_internal.official_exam_attempts for each row
  when (new.submitted_at is not null and old.submitted_at is null) execute function hub_internal.journey_after_completion();
create trigger journey_workbook after update of completed_at on hub_internal.workbook_attempts for each row
  when (new.completed_at is not null and old.completed_at is null) execute function hub_internal.journey_after_completion();
create trigger journey_fluency after insert on hub_internal.fluency_work for each row execute function hub_internal.journey_after_completion();
create trigger journey_mirror after insert on hub_internal.mirror_votes for each row execute function hub_internal.journey_after_completion();
create trigger journey_plan_answer after insert on hub_internal.plan_answers for each row execute function hub_internal.journey_after_completion();
create trigger journey_plan_mark after update of completed on public.hub_plans for each row
  when (new.completed and not old.completed) execute function hub_internal.journey_after_completion();
create trigger journey_unit1 after update of submitted_at on hub_internal.unit1_remedial_attempts for each row
  when (new.phase='post' and new.submitted_at is not null and old.submitted_at is null) execute function hub_internal.journey_after_completion();

create function public.hub_excellence_journey(p_action text,p_data jsonb default '{}',p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  teacher boolean:=p_token is null and hub_internal.learning_teacher();
  lead boolean;
  sid uuid;
  result jsonb;
begin
  if p_action in ('mirror_status','mirror_assign') then
    if not teacher then raise insufficient_privilege; end if;
    if not exists(select 1 from hub_internal.mirror_lessons l join public.school_classes c on c.course=l.course
      where l.id=p_data->>'lesson' and c.id=(p_data->>'class')::uuid and c.archived_at is null)
    then raise insufficient_privilege; end if;
    if p_action='mirror_assign' then
      insert into hub_internal.journey_mirror_targets(lesson_id,class_id,required)
      values (p_data->>'lesson',(p_data->>'class')::uuid,(p_data->>'required')::boolean)
      on conflict(lesson_id,class_id) do update set required=excluded.required;
    end if;
    return to_jsonb(coalesce((select t.required from hub_internal.journey_mirror_targets t
      where t.lesson_id=p_data->>'lesson' and t.class_id=(p_data->>'class')::uuid),false));
  elsif p_action='student' then
    sid:=hub_internal.learning_student(p_token);
  elsif p_action='family' then
    sid:=hub_internal.family_mail_identity(p_token,p_data->>'invite',p_data->>'pin');
  elsif p_action='staff' or p_action='detail' then
    lead:= (p_token is null and exists(select 1 from public.staff_roles where user_id=auth.uid() and role in ('principal','vice_principal')))
      or (p_token ~ '^[a-f0-9]{64}$' and (exists(select 1 from hub_internal.lead_sessions l where l.token_hash=extensions.digest(p_token,'sha256') and l.valid_until>now())
      or exists(select 1 from hub_internal.leadership_accounts l where l.session_hash=extensions.digest(p_token,'sha256') and l.session_until>now())))
      or (p_data->>'key' ~ '^[a-f0-9]{48}$' and exists(select 1 from hub_internal.leadership_accounts l
        where l.role=p_data->>'role' and l.key_hash=extensions.digest(p_data->>'key','sha256')));
    if teacher is not true and lead is not true then raise insufficient_privilege; end if;
    if p_action='staff' then
      return (select coalesce(jsonb_agg(hub_internal.journey_snapshot(s.id,false)||jsonb_build_object(
        'id',s.id,'name',s.full_name,'group',c.id,'group_name',c.name,'grade',c.grade_level) order by c.name,s.full_name),'[]')
      from public.students s join public.school_classes c on c.id=s.class_id where s.active and c.archived_at is null);
    end if;
    sid:=(p_data->>'student')::uuid;
  else raise insufficient_privilege; end if;
  if sid is null or not exists(select 1 from public.students s join public.school_classes c on c.id=s.class_id
    where s.id=sid and s.active and c.archived_at is null) then raise insufficient_privilege; end if;
  if p_action in ('student','family') then perform hub_internal.journey_award(sid); end if;
  result:=hub_internal.journey_snapshot(sid);
  return result||jsonb_build_object(
    'awards',(select coalesce(jsonb_agg(jsonb_build_object('level',a.milestone,'date',a.earned_at) order by a.milestone),'[]')
      from hub_internal.journey_awards a where a.student_id=sid));
end $$;

revoke all on function hub_internal.journey_tasks(uuid),hub_internal.journey_snapshot(uuid,boolean),
  hub_internal.journey_award(uuid),hub_internal.journey_after_completion(),public.hub_excellence_journey(text,jsonb,text)
  from public,anon,authenticated;
grant execute on function public.hub_excellence_journey(text,jsonb,text) to anon,authenticated;
-- Initialize the ledger from current production records, including completed work from earlier terms.
select hub_internal.journey_award(s.id) from public.students s
join public.school_classes c on c.id=s.class_id where s.active and c.archived_at is null;
