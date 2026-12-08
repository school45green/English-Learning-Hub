import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.JOURNEY_PGLITE||'@electric-sql/pglite');
const db=new PGlite();
const student='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const cls='00000000-0000-4000-8000-000000000003';
const activity='00000000-0000-4000-8000-000000000004';
const newActivity='00000000-0000-4000-8000-000000000005';
const plan='00000000-0000-4000-8000-000000000006';
const planTask='00000000-0000-4000-8000-000000000007';
const fluency='00000000-0000-4000-8000-000000000008';
const staff='00000000-0000-4000-8000-000000000009';
const lead='00000000-0000-4000-8000-000000000010';
await db.exec(`
  create role anon; create role authenticated;
  create schema auth; create schema extensions; create schema hub_internal;
  create function auth.uid() returns uuid language sql stable
    as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
  create function extensions.digest(text,text) returns bytea language sql as $$select convert_to($1,'UTF8')$$;
  create table public.staff_roles(user_id uuid,role text);
  insert into public.staff_roles values ('${staff}','teacher'),('${lead}','principal');
  create function hub_internal.learning_teacher() returns boolean language sql stable as $$
    select exists(select 1 from public.staff_roles where user_id=auth.uid() and role='teacher')
  $$;
  create function hub_internal.learning_student(text) returns uuid language sql stable as $$
    select case when $1='test-token' then '${student}'::uuid when $1='other-token' then '${other}'::uuid end
  $$;
  create function hub_internal.family_mail_identity(text,text,text) returns uuid language sql stable as $$
    select case when $1='family-token' then '${student}'::uuid when $1='family-other' then '${other}'::uuid end
  $$;
  create table hub_internal.lead_sessions(token_hash bytea,valid_until timestamptz);
  create table hub_internal.leadership_accounts(role text,key_hash bytea,session_hash bytea,session_until timestamptz);
  create table public.school_classes(id uuid primary key,name text,course text,grade_level text,archived_at timestamptz);
  insert into public.school_classes values ('${cls}','شعبة اختبار','Mega Goal 1','أول ثانوي',null);
  create table public.students(id uuid primary key,class_id uuid,full_name text,active boolean);
  insert into public.students values ('${student}','${cls}','طالبة اختبار',true),('${other}','${cls}','طالبة أخرى',true);
  create table public.activities(id uuid primary key,kind text,title text,published boolean,quiz_closed boolean,quiz_removed boolean,answer_key jsonb);
  create table public.activity_targets(class_id uuid,activity_id uuid);
  create table public.activity_student_targets(student_id uuid,activity_id uuid);
  create table public.submissions(student_id uuid,activity_id uuid,submitted_at timestamptz);
  create table hub_internal.activity_drafts(student_id uuid,activity_id uuid,answers jsonb);
  create table hub_internal.official_exams(id text primary key,title text,manually_closed boolean,released boolean,opens_at timestamptz,closes_at timestamptz,published boolean);
  create table hub_internal.official_exam_classes(class_id uuid,exam_id text);
  create table hub_internal.official_exam_attempts(student_id uuid,exam_id text,submitted_at timestamptz);
  create table hub_internal.official_exam_reopens(student_id uuid,exam_id text,until_at timestamptz,consumed_at timestamptz);
  create table public.hub_plans(id uuid,student_id uuid,title text,kind text,completed boolean);
  create table hub_internal.plan_tasks(id uuid,plan_id uuid);
  create table hub_internal.plan_answers(task_id uuid);
  create table hub_internal.unit1_remedial_plan(state text,classes uuid[],pupils uuid[]);
  create table hub_internal.unit1_remedial_progress(pupil uuid);
  create table hub_internal.unit1_remedial_attempts(pupil uuid,phase text,submitted_at timestamptz);
  create table hub_internal.workbooks(id text primary key,course text,title text);
  create table hub_internal.workbook_lessons(id text primary key,workbook_id text,title text,published boolean);
  create table hub_internal.workbook_attempts(student_id uuid,lesson_id text,completed_at timestamptz);
  create function hub_internal.workbook_scope(p_student uuid,p_lesson text) returns boolean language sql stable as $$
    select p_student='${student}' and p_lesson='reading'
  $$;
  create table hub_internal.fluency_tasks(id uuid,title text,skill text,published boolean,due_at timestamptz,archived boolean);
  create table hub_internal.fluency_targets(student_id uuid,task_id uuid);
  create table hub_internal.fluency_work(student_id uuid,task_id uuid);
  create table hub_internal.mirror_lessons(id text primary key,title text,course text);
  create table hub_internal.mirror_votes(student_id uuid,lesson_id text);
  insert into public.activities values
    ('${activity}','homework','واجب مطلوب',true,false,false,'{}'),
    ('${newActivity}','homework','مسودة',false,false,false,'{}'),
    ('00000000-0000-4000-8000-000000000011','project','اختياري',true,false,false,'{"optional":true}'),
    ('00000000-0000-4000-8000-000000000012','worksheet','ملغى',false,true,true,'{}');
  insert into public.activity_student_targets select '${student}',id from public.activities;
  insert into public.activity_targets values ('${cls}','${activity}');
  insert into hub_internal.activity_drafts values ('${student}','${activity}','{"q":"a"}');
  insert into public.hub_plans values ('${plan}','${student}','خطة','remedial',false);
  insert into hub_internal.plan_tasks values ('${planTask}','${plan}');
  insert into hub_internal.official_exams values ('exam','اختبار',false,false,now()-interval '1 hour',null,true);
  insert into hub_internal.official_exam_classes values ('${cls}','exam');
  insert into hub_internal.official_exam_attempts values ('${student}','exam',null);
  insert into hub_internal.workbooks values ('book','Mega Goal 1','ملزمة');
  insert into hub_internal.workbook_lessons values ('reading','book','قراءة',true);
  insert into hub_internal.workbook_attempts values ('${student}','reading',null);
  insert into hub_internal.fluency_tasks values ('${fluency}','نشاط طلاقة','reading',true,null,false);
  insert into hub_internal.fluency_targets values ('${student}','${fluency}');
  insert into hub_internal.mirror_lessons values ('mirror','تأمل','Mega Goal 1');
`);
await db.exec(await readFile(new URL('../supabase/migrations/20261208110000_excellence_journey.sql',import.meta.url),'utf8'));
const rpc=async (action,data={},token=null)=>(await db.query('select public.hub_excellence_journey($1,$2,$3) value',[action,data,token])).rows[0].value;
const who=async id=>db.query("select set_config('fixture.uid',$1,false)",[id]);
await who('');
await db.exec('set role anon');
await assert.rejects(rpc('student',{},null),/insufficient_privilege/);
await assert.rejects(rpc('staff',{},'test-token'),/insufficient_privilege/);
await assert.rejects(rpc('detail',{student:other},'test-token'),/insufficient_privilege/);
await assert.rejects(db.query('select * from hub_internal.journey_awards'),/permission denied/);
let report=await rpc('student',{student:other},'test-token');
assert.equal(report.total,5);
assert.equal(report.working,3);
assert.deepEqual(Object.keys(report.sections).sort(),['exams','fluency','homework','remedial','workbook']);
assert.equal(report.percent,0);
assert.equal((await rpc('family',{student:other},'family-token')).total,5);
assert.equal((await rpc('family',{student},'family-other')).total,2);
await db.exec('reset role');
await who(staff);
assert.equal(await rpc('mirror_status',{class:cls,lesson:'mirror'}),false);
assert.equal(await rpc('mirror_assign',{class:cls,lesson:'mirror',required:true}),true);
assert.equal((await rpc('staff')).length,2);
assert.equal((await rpc('detail',{student})).sections.mirror.total,1);
await who(lead);
assert.equal((await rpc('staff')).length,2);
await assert.rejects(rpc('mirror_assign',{class:cls,lesson:'mirror',required:false}),/insufficient_privilege/);
await who('');
await db.exec(`
  insert into public.submissions values ('${student}','${activity}',now()),('${student}','${activity}',now());
  update hub_internal.official_exam_attempts set submitted_at=now() where student_id='${student}';
  insert into hub_internal.plan_answers values ('${planTask}');
  insert into hub_internal.fluency_work values ('${student}','${fluency}');
  update hub_internal.workbook_attempts set completed_at=now() where student_id='${student}';
  insert into hub_internal.mirror_votes values ('${student}','mirror');
`);
assert.equal((await db.query("select count(*)::int n from hub_internal.journey_awards where milestone=100")).rows[0].n,1);
report=await rpc('student',{},'test-token');
assert.equal(report.percent,100);
assert.equal(report.done,6);
assert.equal(report.remaining,0);
assert.deepEqual(report.awards.map(x=>x.level),[0,25,50,75,100]);
await db.query('update public.activities set published=true where id=$1',[newActivity]);
report=await rpc('student',{},'test-token');
assert.equal(report.total,7);
assert.equal(report.percent,85);
assert.equal(report.tasks[0].ref,newActivity);
assert.equal(report.awards.at(-1).level,100);
await db.exec(`delete from public.activity_targets; delete from hub_internal.official_exam_classes;
  update hub_internal.journey_mirror_targets set required=false;`);
report=await rpc('student',{},'other-token');
assert.equal(report.total,0);
assert.equal(report.percent,null);
console.log('Journey database checks passed: badge triggers, deduplication, assignments, closures, privacy, history, and empty state');
await db.close();
