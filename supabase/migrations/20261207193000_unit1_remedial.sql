create table hub_internal.unit1_remedial_plan (
  id boolean primary key default true check (id),
  state text not null default 'draft' check (state in ('draft','published','closed')),
  revision integer not null default 0,
  content jsonb not null,
  classes uuid[] not null,
  pupils uuid[] not null default '{}'
);
create table hub_internal.unit1_remedial_progress (
  pupil uuid primary key references public.students(id) on delete restrict,
  content jsonb not null,
  stage integer not null default 0 check (stage between 0 and 3),
  practice jsonb not null default '{}'
);
create table hub_internal.unit1_remedial_attempts (
  id uuid primary key default gen_random_uuid(),
  pupil uuid not null references hub_internal.unit1_remedial_progress(pupil) on delete restrict,
  phase text not null check (phase in ('pre','post')),
  attempt integer not null check (attempt>0 and (phase='post' or attempt=1)),
  answers jsonb not null default '{}',
  revision integer not null default 0,
  submitted_at timestamptz,
  vocabulary integer check (vocabulary between 0 and 5),
  grammar integer check (grammar between 0 and 5),
  weak_skills jsonb,
  unique (pupil,phase,attempt)
);
alter table hub_internal.unit1_remedial_plan enable row level security;
alter table hub_internal.unit1_remedial_progress enable row level security;
alter table hub_internal.unit1_remedial_attempts enable row level security;
revoke all on hub_internal.unit1_remedial_plan,hub_internal.unit1_remedial_progress,hub_internal.unit1_remedial_attempts from public,anon,authenticated;

insert into hub_internal.unit1_remedial_plan(content,classes)
select $content${"vocab":[["Astronaut","A person who travels into space","رائد فضاء","The astronaut traveled to the Moon.","🧑‍🚀"],["Immigrant","A person who moves to another country to live there","مهاجر","The immigrant started a new life in Canada.","🧳"],["Global","Worldwide","عالمي","Climate change is a global issue.","🌍"],["Communicate","To exchange information","يتواصل","We communicate by email and video calls.","💬"],["Enormous","Very large","ضخم","An enormous whale swam past the boat.","🐋"]],"grammar":[["Simple Present","Used for habits and routines.","She studies English every day."],["Present Progressive","Used for actions happening now.","They are watching TV now."],["Simple Past","Used for completed past actions.","I finished my homework yesterday."],["Present Perfect","Have/Has + Past Participle.","He has lived in Riyadh for five years."],["Since and For","Since introduces a starting point. For introduces a period of time.","Since 2020 / For five years."]],"questions":[{"id":"q1","skill":"vocabulary","prompt":"A person who travels into space is an ______.","choices":["astronaut","farmer","teacher","driver"],"key":0,"why":"An astronaut is trained to travel into space."},{"id":"q2","skill":"vocabulary","prompt":"A person who leaves their country to live in another country is an ______.","choices":["inventor","immigrant","engineer","artist"],"key":1,"why":"An immigrant moves to another country to live there."},{"id":"q3","skill":"vocabulary","prompt":"The word “global” means ______.","choices":["local","small","worldwide","old"],"key":2,"why":"Global means worldwide."},{"id":"q4","skill":"vocabulary","prompt":"The Internet helps people ______ with each other.","choices":["sleep","communicate","cook","drive"],"key":1,"why":"Communicate means to exchange information."},{"id":"q5","skill":"vocabulary","prompt":"The word “enormous” means ______.","choices":["very small","very slow","very old","very large"],"key":3,"why":"Enormous means very large."},{"id":"q6","skill":"grammar","prompt":"She ______ English every day.","choices":["study","studies","studying","studied"],"key":1,"why":"Every day signals a habit. With she, study changes to studies."},{"id":"q7","skill":"grammar","prompt":"They ______ watching TV now.","choices":["is","am","are","be"],"key":2,"why":"Use are + verb-ing with they for an action happening now."},{"id":"q8","skill":"grammar","prompt":"I ______ my homework yesterday.","choices":["finish","finishes","finishing","finished"],"key":3,"why":"Yesterday signals a completed past action, so use finished."},{"id":"q9","skill":"grammar","prompt":"He has ______ in Riyadh for five years.","choices":["live","lived","lives","living"],"key":1,"why":"After has, use the past participle lived."},{"id":"q10","skill":"grammar","prompt":"We have studied English ______ 2020.","choices":["since","for","at","on"],"key":0,"why":"2020 is a starting point, so use since. Use for with a length of time."}],"practice":[{"id":"q1","skill":"vocabulary","prompt":"An ______ works on a spacecraft.","choices":["artist","astronaut","teacher","driver"],"key":1,"why":"A spacecraft travels in space, where astronauts work."},{"id":"q2","skill":"vocabulary","prompt":"Ali moved to another country to live there. He is an ______.","choices":["immigrant","inventor","engineer","artist"],"key":0,"why":"An immigrant moves to a new country to live there."},{"id":"q3","skill":"vocabulary","prompt":"A ______ event can be watched around the world.","choices":["local","slow","global","tiny"],"key":2,"why":"Around the world means global."},{"id":"q4","skill":"vocabulary","prompt":"We use video calls to ______ with our friends.","choices":["drive","communicate","sleep","cook"],"key":1,"why":"A call lets two people exchange information."},{"id":"q5","skill":"vocabulary","prompt":"The whale was ______. It was very large.","choices":["small","slow","old","enormous"],"key":3,"why":"Enormous means very large."},{"id":"q6","skill":"grammar","prompt":"My brother ______ to school every morning.","choices":["walk","walks","walking","walked"],"key":1,"why":"Every morning is a routine. Add -s to walk with my brother."},{"id":"q7","skill":"grammar","prompt":"Look! The students ______ reading now.","choices":["is","am","are","be"],"key":2,"why":"The students is plural, so use are before reading."},{"id":"q8","skill":"grammar","prompt":"We ______ a museum last Saturday.","choices":["visit","visits","visiting","visited"],"key":3,"why":"Last Saturday refers to a completed past event."},{"id":"q9","skill":"grammar","prompt":"She has ______ English for two years.","choices":["study","studied","studies","studying"],"key":1,"why":"The present perfect uses has + studied, the past participle."},{"id":"q10","skill":"grammar","prompt":"They have lived here ______ six months.","choices":["since","for","at","on"],"key":1,"why":"Six months is a duration, so use for."}]}$content$::jsonb,
  array(select id from public.school_classes where course='Mega Goal 1' and archived_at is null
    and regexp_replace(name,'[[:space:]]*[—–-][[:space:]]*[0-9٠-٩]+[[:space:]]*$','') in ('أول ثانوي ١','أول ثانوي ٢','أول ثانوي 1','أول ثانوي 2'));

-- Used only inside the authorized RPC. Answer keys never enter report rows.
create function hub_internal.unit1_remedial_metrics(target uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'pre',(select vocabulary+grammar from hub_internal.unit1_remedial_attempts
      where pupil=target and phase='pre' and submitted_at is not null),
    'first_post',(select vocabulary+grammar from hub_internal.unit1_remedial_attempts
      where pupil=target and phase='post' and attempt=1 and submitted_at is not null),
    'attempts',(select count(*) from hub_internal.unit1_remedial_attempts
      where pupil=target and phase='post' and submitted_at is not null),
    'best',best.vocabulary+best.grammar,'vocabulary',best.vocabulary,'grammar',best.grammar,
    'weak_skills',best.weak_skills,
    'history',(select coalesce(jsonb_agg(jsonb_build_object('attempt',a.attempt,'score',a.vocabulary+a.grammar,'submitted_at',a.submitted_at)
      order by a.attempt),'[]') from hub_internal.unit1_remedial_attempts a
      where pupil=target and phase='post' and a.submitted_at is not null),
    'started',exists(select 1 from hub_internal.unit1_remedial_progress where pupil=target)
  ) from (values (1)) seed(x)
  left join lateral (select vocabulary,grammar,weak_skills from hub_internal.unit1_remedial_attempts
    where pupil=target and phase='post' and submitted_at is not null
    order by vocabulary+grammar desc,attempt desc limit 1) best on true
$$;
revoke all on function hub_internal.unit1_remedial_metrics(uuid) from public,anon,authenticated;

create function public.hub_unit1_remedial(p_action text, p_data jsonb default '{}', p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  cfg hub_internal.unit1_remedial_plan%rowtype;
  progress hub_internal.unit1_remedial_progress%rowtype;
  job hub_internal.unit1_remedial_attempts%rowtype;
  pupil_id uuid;
  teacher boolean;
  lead boolean:=false;
  opts jsonb;
  source jsonb;
  answers_in jsonb;
  list_q jsonb;
  part text;
  best_result jsonb;
  visible_scope boolean;
  group_ids uuid[];
  pupil_ids uuid[];
  nxt integer;
begin
  teacher:=p_token is null and hub_internal.learning_teacher();
  if p_action in ('teacher','settings') and not teacher then raise insufficient_privilege; end if;
  if p_action='lead' then
    lead:=(p_token ~ '^[a-f0-9]{64}$' and (
      exists(select 1 from hub_internal.lead_sessions l where l.token_hash=extensions.digest(p_token,'sha256') and l.valid_until>now()) or
      exists(select 1 from hub_internal.leadership_accounts l where l.session_hash=extensions.digest(p_token,'sha256') and l.session_until>now())))
      or (p_data->>'key' ~ '^[a-f0-9]{48}$' and exists(select 1 from hub_internal.leadership_accounts l
        where l.role=p_data->>'role' and l.key_hash=extensions.digest(p_data->>'key','sha256')))
      or (p_token is null and exists(select 1 from public.staff_roles r where r.user_id=auth.uid() and r.role in ('principal','vice_principal')));
    if lead is not true then raise insufficient_privilege; end if;
  end if;
  if p_action='settings' then
    select * into cfg from hub_internal.unit1_remedial_plan for update;
  else
    select * into cfg from hub_internal.unit1_remedial_plan for share;
  end if;
  if p_action='family' then
    pupil_id:=hub_internal.family_mail_identity(p_token,p_data->>'invite',p_data->>'pin');
    if pupil_id is null then raise insufficient_privilege;end if;
    best_result:=hub_internal.unit1_remedial_metrics(pupil_id);
    if best_result->>'first_post' is null then return null;end if;
    return best_result - 'history';
  end if;
  if p_action in ('teacher','lead') then
    return jsonb_build_object('state',cfg.state,'rows',(select coalesce(jsonb_agg(
      hub_internal.unit1_remedial_metrics(s.id)||jsonb_build_object('id',s.id,'class_id',c.id,'name',s.full_name,'class_name',c.name)
      order by c.name,s.full_name),'[]')
      from public.students s join public.school_classes c on c.id=s.class_id
      where c.course='Mega Goal 1' and c.archived_at is null and s.active
      and ((p_action='teacher' and (c.id=any(cfg.classes) or s.id=any(cfg.pupils))) or
        exists(select 1 from hub_internal.unit1_remedial_progress p where p.pupil=s.id))
      and (p_action='teacher' or exists(select 1 from hub_internal.unit1_remedial_attempts a where a.pupil=s.id and a.phase='post' and a.submitted_at is not null))))
      ||case when teacher and p_action='teacher' then jsonb_build_object('content',cfg.content,'revision',cfg.revision,
        'classes',cfg.classes,'pupils',cfg.pupils) else '{}'::jsonb end;
  end if;
  if p_action='settings' then
    if (p_data->>'revision')::integer is distinct from cfg.revision then raise exception 'تغيّرت الإعدادات. أعيدي فتح الخطة.';end if;
    opts:=p_data->'content';
    select coalesce(array_agg(distinct value::uuid),'{}') into group_ids from jsonb_array_elements_text(p_data->'classes');
    select coalesce(array_agg(distinct value::uuid),'{}') into pupil_ids from jsonb_array_elements_text(p_data->'pupils');
    if p_data->>'state' is null or p_data->>'state' not in ('draft','published','closed')
      or (p_data->>'state'='published' and cardinality(group_ids)+cardinality(pupil_ids)=0)
      or (select count(*) from public.school_classes where id=any(group_ids) and course='Mega Goal 1' and archived_at is null)<>cardinality(group_ids)
      or (select count(*) from public.students s join public.school_classes c on c.id=s.class_id where s.id=any(pupil_ids)
            and s.active and c.course='Mega Goal 1' and c.archived_at is null)<>cardinality(pupil_ids)
      or coalesce(octet_length(opts::text),0) not between 1 and 42000
      or jsonb_array_length(opts->'questions') is distinct from 10
      or jsonb_array_length(opts->'practice') is distinct from 10
      or jsonb_array_length(opts->'grammar') is distinct from 5
      or jsonb_array_length(opts->'vocab') is distinct from 5
    then raise exception 'تحققي من المحتوى والفصول المستهدفة.';end if;
    foreach part in array array['questions','practice'] loop
      if (select count(distinct q->>'id') from jsonb_array_elements(opts->part) q)<>10 or
        (select count(*) from jsonb_array_elements(opts->part) q where q->>'skill'='vocabulary')<>5 or
        (select count(*) from jsonb_array_elements(opts->part) q where q->>'skill'='grammar')<>5 or
        exists(select 1 from jsonb_array_elements(opts->part) q where
          coalesce(q->>'id','') !~ '^q(10|[1-9])$' or coalesce(length(trim(q->>'prompt')),0) not between 1 and 500
          or coalesce(length(trim(q->>'why')),0) not between 1 and 500 or coalesce(q->>'key','') !~ '^[0-3]$'
          or jsonb_array_length(q->'choices') is distinct from 4
          or (select count(distinct lower(trim(choice))) from jsonb_array_elements_text(q->'choices') choice where length(trim(choice)) between 1 and 200)<>4
        ) then raise exception 'يلزم أربعة خيارات مختلفة وإجابة وتفسير لكل سؤال.';end if;
    end loop;
    update hub_internal.unit1_remedial_plan set state=p_data->>'state',revision=revision+1,content=opts,classes=group_ids,pupils=pupil_ids;
    return 'true'::jsonb;
  end if;
  pupil_id:=hub_internal.learning_student(p_token);
  if pupil_id is null then raise insufficient_privilege; end if;
  visible_scope:=exists(select 1 from public.students s join public.school_classes c on c.id=s.class_id
    where s.id=pupil_id and s.active and c.course='Mega Goal 1' and c.archived_at is null
    and (s.id=any(cfg.pupils) or c.id=any(cfg.classes)));
  if p_action='view' and (not visible_scope or cfg.state<>'published') then
    if cfg.state='closed' then
      best_result:=hub_internal.unit1_remedial_metrics(pupil_id);
      if best_result->>'pre' is not null then return jsonb_build_object('closed',true,'metrics',best_result);end if;
    end if;
    return null;
  end if;
  if cfg.state<>'published' or not visible_scope then raise insufficient_privilege;end if;
  if p_action<>'view' then
    insert into hub_internal.unit1_remedial_progress(pupil,content)
    values(pupil_id,cfg.content) on conflict(pupil) do nothing;
    select * into progress from hub_internal.unit1_remedial_progress where pupil=pupil_id for update;
  else
    select * into progress from hub_internal.unit1_remedial_progress where pupil=pupil_id;
  end if;
  source:=coalesce(progress.content,cfg.content);
  if p_action='advance' then
    if progress.stage=1 then
      update hub_internal.unit1_remedial_progress set stage=2 where pupil=pupil_id;
    elsif progress.stage=2 and (select count(*) from jsonb_object_keys(progress.practice))=10 then
      update hub_internal.unit1_remedial_progress set stage=3 where pupil=pupil_id;
    else raise exception 'أكملي المرحلة الحالية أولًا.'; end if;
    return 'true'::jsonb;
  end if;
  if p_action='practice' then
    if progress.stage<2 then raise insufficient_privilege;end if;
    select q into opts from jsonb_array_elements(source->'practice') q where q->>'id'=p_data->>'question';
    if opts is null or coalesce(p_data->>'choice','') !~ '^[0-3]$' then raise exception 'اختيار غير صالح.';end if;
    update hub_internal.unit1_remedial_progress
      set practice=practice||jsonb_build_object(opts->>'id',(p_data->>'choice')::integer) where pupil=pupil_id;
    return jsonb_build_object('correct',opts->>'key'=p_data->>'choice','key',opts->'key','why',opts->>'why');
  end if;
  if p_action in ('start','save','submit') then
    part:=p_data->>'phase';
    if (part='pre' and progress.stage=0) or (part='post' and progress.stage=3) then
      select * into job from hub_internal.unit1_remedial_attempts
        where pupil=pupil_id and phase=part order by attempt desc limit 1 for update;
      if p_action='start' and (job.id is null or job.submitted_at is not null) then
        nxt:=coalesce(job.attempt,0)+1;
        insert into hub_internal.unit1_remedial_attempts(pupil,phase,attempt) values(pupil_id,part,nxt) returning * into job;
      end if;
    elsif p_action='submit' and part='pre' then
      select * into job from hub_internal.unit1_remedial_attempts where pupil=pupil_id and phase='pre';
    else raise insufficient_privilege;end if;
    if job.id is null then raise exception 'ابدئي التقويم أولًا.';end if;
    if p_action in ('save','submit') then
      if (p_data->>'id')::uuid is distinct from job.id then raise exception 'افتحي المحاولة الحالية مجددًا.';end if;
      if job.submitted_at is not null and p_action='submit' then return hub_internal.unit1_remedial_metrics(pupil_id);end if;
      if job.submitted_at is not null or (p_data->>'revision')::integer is distinct from job.revision then
        raise exception 'تغيّرت المحاولة. أعيدي فتح الخطة لاستكمالها.';end if;
      answers_in:=p_data->'answers';
      if jsonb_typeof(answers_in) is distinct from 'object' or length(answers_in::text)>240
        or exists(select 1 from jsonb_each_text(answers_in) a where a.key !~ '^q(10|[1-9])$' or coalesce(a.value,'') !~ '^[0-3]$')
        or (p_action='submit' and (select count(*) from jsonb_object_keys(answers_in))<>10)
      then raise exception 'أكملي الإجابات أولًا.';end if;
      if p_action='save' then
        update hub_internal.unit1_remedial_attempts set answers=answers_in,revision=revision+1 where id=job.id returning * into job;
        return to_jsonb(job.revision);
      end if;
      update hub_internal.unit1_remedial_attempts set answers=answers_in,revision=revision+1,submitted_at=now(),
        (vocabulary,grammar,weak_skills)=(select
          count(*) filter (where q->>'skill'='vocabulary' and q->>'key'=answers_in->>(q->>'id')),
          count(*) filter (where q->>'skill'='grammar' and q->>'key'=answers_in->>(q->>'id')),
          coalesce(jsonb_agg(q->>'skill') filter (where q->>'key'<>answers_in->>(q->>'id')),'[]')
          from jsonb_array_elements(source->'questions') q)
        where id=job.id;
      if part='pre' then update hub_internal.unit1_remedial_progress set stage=1 where pupil=pupil_id;end if;
      return hub_internal.unit1_remedial_metrics(pupil_id);
    end if;
  elsif p_action='view' then
    select * into job from hub_internal.unit1_remedial_attempts where pupil=pupil_id and submitted_at is null order by attempt desc limit 1;
  else raise insufficient_privilege;end if;
  select jsonb_agg(q-'key'-'why' order by step) into list_q
  from jsonb_array_elements(source->'questions') with ordinality x(q,step);
  if p_action='start' then return jsonb_build_object('id',job.id,'phase',job.phase,'attempt',job.attempt,'revision',job.revision,'answers',job.answers,'questions',list_q);end if;
  return jsonb_build_object('stage',coalesce(progress.stage,0),'metrics',hub_internal.unit1_remedial_metrics(pupil_id),
    'draft',case when job.id is not null then jsonb_build_object('id',job.id,'phase',job.phase,'attempt',job.attempt,'revision',job.revision,'answers',job.answers,'questions',list_q) end,
    'learn',case when progress.stage>=1 then source - 'questions' - 'practice' end,
    'practice',case when progress.stage>=2 then (select jsonb_agg(q-'key'-'why' order by step)
      from jsonb_array_elements(source->'practice') with ordinality x(q,step)) end,
    'practice_answers',coalesce(progress.practice,'{}'),
    'review',case when progress.stage=3 then (select jsonb_build_object('answers',a.answers,'questions',source->'questions')
      from hub_internal.unit1_remedial_attempts a where a.pupil=pupil_id and a.phase='post' and a.submitted_at is not null order by a.attempt desc limit 1) end);
end $$;
revoke all on function public.hub_unit1_remedial(text,jsonb,text) from public;
grant execute on function public.hub_unit1_remedial(text,jsonb,text) to anon,authenticated;
