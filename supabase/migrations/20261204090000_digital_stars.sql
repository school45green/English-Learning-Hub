create extension if not exists pg_cron with schema pg_catalog;
create table hub_internal.star_settings(id boolean primary key default true check(id), start_day date not null default (now() at time zone 'Asia/Riyadh')::date, visible boolean not null default true);
insert into hub_internal.star_settings default values;
create table hub_internal.star_days(student_id uuid not null references public.students(id), local_day date not null, primary key(student_id,local_day));
create index on hub_internal.star_days(local_day);
create table hub_internal.star_consents(student_id uuid primary key references public.students(id), approved boolean not null, changed_at timestamptz not null default now());
create table hub_internal.star_archive(week date primary key, start_day date not null, ranks jsonb not null);
alter table hub_internal.star_settings enable row level security;
alter table hub_internal.star_days enable row level security;
alter table hub_internal.star_consents enable row level security;
alter table hub_internal.star_archive enable row level security;
revoke all on hub_internal.star_settings,hub_internal.star_days,hub_internal.star_consents,hub_internal.star_archive from public,anon,authenticated;

create function hub_internal.star_roster() returns table(student_id uuid,full_name text,class_name text)
language sql stable set search_path='' as $$
 select s.id,s.full_name,c.name from public.students s join public.school_classes c on c.id=s.class_id
 where s.active and c.archived_at is null and c.name not like '%تجريبي%' and
 (c.course,c.grade_level) in (('Mega Goal 1','أول ثانوي'),('Mega Goal 3','ثالث ثانوي'))
$$;
create function hub_internal.star_login() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_schema='auth' then
  insert into hub_internal.star_days
  select a.student_id,(clock_timestamp() at time zone 'Asia/Riyadh')::date from public.student_accounts a
   join hub_internal.star_roster() r on r.student_id=a.student_id where a.user_id=new.user_id on conflict do nothing;
 else
  insert into hub_internal.star_days select r.student_id,(clock_timestamp() at time zone 'Asia/Riyadh')::date
   from hub_internal.star_roster() r where r.student_id=new.student_id on conflict do nothing;
 end if;
 return new;
end $$;
create trigger hub_stars_pin_login after insert or update of token_hash on hub_internal.student_sessions for each row execute function hub_internal.star_login();
create trigger hub_stars_account_login after insert on auth.sessions for each row execute function hub_internal.star_login();

create function hub_internal.star_rank(p_start date,p_end date)
returns table(place bigint,student_id uuid,full_name text,class_name text,days bigint,completed bigint,percent numeric)
language sql stable set search_path='' as $$
 with visits as (
   select d.student_id,count(*) days from hub_internal.star_days d where d.local_day between p_start and p_end group by 1
 ), bounds as (
   select p_start::timestamp at time zone 'Asia/Riyadh' lo,(p_end+1)::timestamp at time zone 'Asia/Riyadh' hi
 ), attempts as (
   select s.student_id,'quiz:'||s.activity_id activity from public.submissions s cross join bounds b
   where s.submitted_at>=b.lo and s.submitted_at<b.hi and s.status in ('submitted','reviewed','returned')
   union
   select w.student_id,'workbook:'||w.lesson_id from hub_internal.workbook_attempts w cross join bounds b where w.completed_at>=b.lo and w.completed_at<b.hi
   union
   select f.student_id,'fluency:'||f.task_id from hub_internal.fluency_work f cross join bounds b where f.submitted_at>=b.lo and f.submitted_at<b.hi
 ), totals as (select a.student_id,count(*) completed from attempts a group by 1), ranked as (
   select r.*,coalesce(v.days,0) days,coalesce(t.completed,0) completed
   from hub_internal.star_roster() r left join visits v using(student_id) left join totals t using(student_id)
 )
 select row_number() over(order by r.days desc,r.completed desc,r.student_id),r.student_id,r.full_name,r.class_name,r.days,r.completed,
  round(100.0*r.days/greatest(1,p_end-p_start+1),1) from ranked r
$$;
create function hub_internal.star_week(d date) returns date language sql immutable set search_path='' as $$select d-extract(dow from d)::int$$;
create function hub_internal.star_finalize() returns void language sql set search_path='' as $$
 insert into hub_internal.star_archive
 select w.week,greatest(w.week,s.start_day),coalesce((select jsonb_agg(to_jsonb(r) order by r.place)
  from hub_internal.star_rank(greatest(w.week,s.start_day),w.week+6) r),'[]')
 from hub_internal.star_settings s cross join lateral (
  select hub_internal.star_week(s.start_day)+i*7 week from generate_series(
  0,(hub_internal.star_week((now() at time zone 'Asia/Riyadh')::date)-hub_internal.star_week(s.start_day))/7-1) i
 ) w where not exists(select 1 from hub_internal.star_archive a where a.week=w.week)
 on conflict do nothing
$$;
create function hub_internal.star_public(p_rows jsonb) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(case when c.approved and position(' ' in r.full_name)>0 then
  jsonb_build_object('place',j->'place','name',split_part(r.full_name,' ',1)||' '||left(regexp_replace(r.full_name,'^.*[[:space:]]+',''),1)||'.','percent',j->'percent')
  else jsonb_build_object('place',j->'place') end order by (j->>'place')::int),'[]')
 from jsonb_array_elements(coalesce(p_rows,'[]')) j
 left join hub_internal.star_consents c on c.student_id=(j->>'student_id')::uuid
 left join hub_internal.star_roster() r on r.student_id=c.student_id
 where (j->>'place')::int<=10 and (j->>'days')::int>0
$$;
create function public.hub_stars_board() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Riyadh')::date; w date:=hub_internal.star_week(today); s hub_internal.star_settings%rowtype; a hub_internal.star_archive%rowtype; live jsonb;
begin
 select * into strict s from hub_internal.star_settings;
 if not s.visible then return '{"visible":false}';end if;
 select jsonb_agg(to_jsonb(r) order by r.place) into live from hub_internal.star_rank(greatest(w,s.start_day),today) r where r.place<=10;
 select * into a from hub_internal.star_archive where week=w-7;
 return jsonb_build_object('visible',true,'week',w,'from',greatest(w,s.start_day),'through',today,
 'top',hub_internal.star_public(live),'previous_week',a.week,'previous_top',hub_internal.star_public(a.ranks));
end $$;
create function public.hub_stars_teacher(p_week date default null,p_visible boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Riyadh')::date; w date:=hub_internal.star_week(today); s hub_internal.star_settings%rowtype; a hub_internal.star_archive%rowtype; live jsonb;
begin
 if not hub_internal.learning_teacher() then raise insufficient_privilege;end if;
 if p_visible is not null then update hub_internal.star_settings set visible=p_visible;end if;
 select * into strict s from hub_internal.star_settings;
 if p_week is not null and p_week<>w then
  select * into strict a from hub_internal.star_archive where week=p_week;
  live:=a.ranks;
 else
  select coalesce(jsonb_agg(to_jsonb(r) order by r.place),'[]') into live from hub_internal.star_rank(greatest(w,s.start_day),today) r;
 end if;
 return jsonb_build_object('visible',s.visible,'week',coalesce(a.week,w),'current',w,'from',coalesce(a.start_day,greatest(w,s.start_day)),
 'through',coalesce(a.week+6,today),'rows',live,'archives',(select coalesce(jsonb_agg(week order by week desc),'[]') from hub_internal.star_archive));
end $$;
create function public.hub_stars_family(p_invite text,p_pin text,p_allow boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
 if public.hub_family(p_invite,p_pin) is null then return null;end if;
 select student_id into strict sid from public.parent_access where invite_hash=extensions.digest(p_invite,'sha256');
 if p_allow is not null then
  insert into hub_internal.star_consents(student_id,approved) values(sid,p_allow)
  on conflict(student_id) do update set approved=excluded.approved,changed_at=now();
 end if;
 return jsonb_build_object('approved',coalesce((select approved from hub_internal.star_consents where student_id=sid),false));
end $$;
revoke all on function hub_internal.star_roster(),hub_internal.star_login(),hub_internal.star_rank(date,date),hub_internal.star_week(date),hub_internal.star_finalize(),hub_internal.star_public(jsonb),public.hub_stars_board(),public.hub_stars_teacher(date,boolean),public.hub_stars_family(text,text,boolean) from public,anon,authenticated;
grant execute on function public.hub_stars_board(),public.hub_stars_family(text,text,boolean) to anon,authenticated;
grant execute on function public.hub_stars_teacher(date,boolean) to authenticated;
-- Riyadh UTC+03. Retry daily, filling any missed weeks.
select cron.schedule('hub-digital-stars-weekly-archive','5 21 * * *',$job$select hub_internal.star_finalize();$job$);
