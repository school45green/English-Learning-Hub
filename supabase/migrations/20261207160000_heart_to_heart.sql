create table hub_internal.heart_letters(
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  sender_id uuid references public.students(id),
  class_id uuid references public.school_classes(id),
  category text not null check(category in ('thanks','love','achievement','heart','support','feelings','idea')),
  body text not null check(length(body) between 1 and 1500),
  sent_day date not null default (now() at time zone 'Asia/Riyadh')::date,
  seen boolean not null default false,
  archived boolean not null default false,
  check ((sender_id is null)=(class_id is null))
);
create table hub_internal.heart_send_limits(
  student_id uuid primary key references public.students(id),
  local_day date not null,
  sent integer not null
);
create table hub_internal.heart_encouragement(
  id uuid primary key default gen_random_uuid(),
  body text not null check(length(body) between 1 and 1500),
  sent_at timestamptz not null default now(),
  reply_to uuid references hub_internal.heart_letters(id) on delete set null
);
create table hub_internal.heart_recipients(
  recipient_id uuid not null references public.students(id),
  encouragement_id uuid not null references hub_internal.heart_encouragement(id),
  seen boolean not null default false,
  primary key(recipient_id,encouragement_id)
);
create table hub_internal.heart_phrases(
  id bigint generated always as identity primary key,
  ar text not null check(length(ar) between 1 and 400),
  en text not null check(length(en) between 1 and 400),
  available_from date not null default date '2026-01-01'
);
alter table hub_internal.heart_letters enable row level security;
alter table hub_internal.heart_send_limits enable row level security;
alter table hub_internal.heart_encouragement enable row level security;
alter table hub_internal.heart_recipients enable row level security;
alter table hub_internal.heart_phrases enable row level security;
revoke all on hub_internal.heart_letters,hub_internal.heart_send_limits,
  hub_internal.heart_encouragement,hub_internal.heart_recipients,hub_internal.heart_phrases from public, anon, authenticated;

create function public.hub_heart(p_action text,p_data jsonb default '{}',p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  teacher boolean:=p_token is null and hub_internal.learning_teacher();
  pupil uuid;
  item uuid;
  target uuid;
  message text;
  audience text;
  letter hub_internal.heart_letters%rowtype;
  local_today date:=(now() at time zone 'Asia/Riyadh')::date;
  count_sent integer;
  inbox jsonb;
  page_no integer;
  arabic text;
  english text;
begin
  if not teacher then
    pupil:=hub_internal.learning_student(p_token);
    if pupil is null or not exists(select 1 from public.students s join public.school_classes c on c.id=s.class_id
       where s.id=pupil and c.archived_at is null) then raise insufficient_privilege;end if;
  end if;
  if p_action='status' then
    if teacher then
      return jsonb_build_object('unread',(select count(*) from hub_internal.heart_letters where not seen and not archived));
    end if;
    return jsonb_build_object('unread',(select count(*) from hub_internal.heart_recipients where recipient_id=pupil and not seen),
      'daily',(select to_jsonb(f)-'id'-'available_from' from hub_internal.heart_phrases f where available_from<=local_today order by id
        offset mod(local_today-date '2026-01-01',greatest(1,(select count(*)::integer from hub_internal.heart_phrases where available_from<=local_today))) limit 1));
  end if;
  if not teacher then
    if p_action='student_inbox' then
      -- Mark only messages from the slice returned to this student.
      with recent as (select e.id,e.body,e.sent_at,e.reply_to is not null as is_reply,r.seen
        from hub_internal.heart_recipients r join hub_internal.heart_encouragement e on e.id=r.encouragement_id
        where r.recipient_id=pupil order by e.sent_at desc,e.id desc limit 100),
      seen_rows as (update hub_internal.heart_recipients set seen=true
        where recipient_id=pupil and encouragement_id in (select id from recent) and not seen)
      select coalesce(jsonb_agg(to_jsonb(recent) order by sent_at desc,id desc),'[]') into inbox from recent;
      return inbox;
    end if;
    if p_action is distinct from 'send_letter' then raise insufficient_privilege;end if;
    message:=btrim(p_data->>'body');
    item:=(p_data->>'request_id')::uuid;
    if item is null or coalesce(length(message),0) not between 1 and 1500
      or coalesce(p_data->>'category','') not in ('thanks','love','achievement','heart','support','feelings','idea')
      then raise exception 'اختاري نوع الرسالة واكتبيها قبل الإرسال.';end if;
    perform pg_advisory_xact_lock(hashtextextended('heart-send:'||pupil::text,0));
    if exists(select 1 from hub_internal.heart_letters where request_id=item) then return 'true';end if;
    update hub_internal.heart_send_limits set local_day=local_today,
      sent=case when local_day=local_today then sent+1 else 1 end
      where student_id=pupil returning sent into count_sent;
    if count_sent>4 then raise exception 'وصلتِ إلى حد الرسائل اليوم. يمكنكِ الكتابة غدًا.';end if;
    if count_sent is null then insert into hub_internal.heart_send_limits values(pupil,local_today,1);end if;
    if coalesce((p_data->>'anonymous')::boolean,true) then
      insert into hub_internal.heart_letters(request_id,category,body)
      values(item,p_data->>'category',message);
    else
      insert into hub_internal.heart_letters(request_id,sender_id,class_id,category,body)
      select item,pupil,s.class_id,p_data->>'category',message from public.students s where s.id=pupil;
    end if;
    return 'true';
  end if;

  if p_action='teacher_inbox' then
    page_no:=greatest(0,least(1000,coalesce((p_data->>'page')::integer,0)));
    return jsonb_build_object(
      'stats',(select coalesce(jsonb_object_agg(category,n),'{}') from (
        select category,count(*) n from hub_internal.heart_letters group by category) totals),
      'classes',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]')
        from public.school_classes where archived_at is null and name not like '%تجريبي%'),
      'students',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.full_name,'class',c.name) order by s.full_name),'[]')
        from public.students s join public.school_classes c on c.id=s.class_id
        where s.active and c.archived_at is null and c.name not like '%تجريبي%'),
      'letters',(select coalesce(jsonb_agg(to_jsonb(x) order by sent_day desc,seen,id),'[]') from (
        select l.id,l.category,l.body,l.sent_day,l.seen,l.archived,s.full_name as name,c.name as class_name,
          s.id is not null and s.active and c.archived_at is null as replyable,
          (select coalesce(jsonb_agg(e.body order by e.sent_at),'[]') from hub_internal.heart_encouragement e
            where e.reply_to=l.id) as replies
        from hub_internal.heart_letters l
        left join public.students s on s.id=l.sender_id
        left join public.school_classes c on c.id=l.class_id
        where l.archived=coalesce((p_data->>'archived')::boolean,false)
         and (nullif(p_data->>'category','') is null or l.category=p_data->>'category')
         and (nullif(p_data->>'class','') is null or l.class_id=(nullif(p_data->>'class',''))::uuid)
         and (nullif(p_data->>'date','') is null or l.sent_day=(nullif(p_data->>'date',''))::date)
        order by sent_day desc,seen,id offset page_no*25 limit 26) x)
    );
  elsif p_action='phrases' then
    return (select coalesce(jsonb_agg(to_jsonb(f) order by id),'[]') from hub_internal.heart_phrases f);
  elsif p_action='save_phrase' then
    arabic:=btrim(p_data->>'ar'); english:=btrim(p_data->>'en');
    if coalesce(length(arabic),0) not between 1 and 400 or coalesce(length(english),0) not between 1 and 400
      then raise exception 'اكتبي العبارة باللغتين.';end if;
    if p_data->>'id' is null then
      insert into hub_internal.heart_phrases(ar,en,available_from) values(arabic,english,local_today+1);
    else
      update hub_internal.heart_phrases set ar=arabic,en=english where id=(p_data->>'id')::bigint;
    end if;
    return 'true';
  end if;

  item:=(p_data->>'id')::uuid;
  if p_action='mark_read' then
    update hub_internal.heart_letters set seen=true where id=item;
  elsif p_action='archive' then
    update hub_internal.heart_letters set archived=true,seen=true where id=item;
  elsif p_action='restore' then
    update hub_internal.heart_letters set archived=false where id=item;
  elsif p_action='delete' then
    delete from hub_internal.heart_letters where id=item;
  elsif p_action in ('reply','encourage') then
    message:=btrim(p_data->>'body');
    if coalesce(length(message),0) not between 1 and 1500 then raise exception 'اكتبي رسالة قبل الإرسال.';end if;
    if p_action='reply' then
      select * into letter from hub_internal.heart_letters where id=item for update;
      if letter.sender_id is null then raise exception 'الرد الفردي متاح للرسائل المرسلة بالاسم.';end if;
      audience:='student';
      target:=letter.sender_id;
    else
      audience:=p_data->>'audience';
      target:=(nullif(p_data->>'target',''))::uuid;
      if coalesce(audience,'') not in ('student','class','all') then raise exception 'اختاري مستلمة الرسالة.';end if;
    end if;
    insert into hub_internal.heart_encouragement(body,reply_to)
    values(message,case when p_action='reply' then item end) returning id into item;
    insert into hub_internal.heart_recipients(recipient_id,encouragement_id)
    select s.id,item from public.students s join public.school_classes c on c.id=s.class_id
    where s.active and c.archived_at is null and c.name not like '%تجريبي%'
     and (audience='all' or (audience='class' and s.class_id=target) or (audience='student' and s.id=target));
    if not found then raise exception 'لا توجد طالبات نشطات للفئة المحددة.';end if;
    if p_action='reply' then update hub_internal.heart_letters set seen=true where id=letter.id;end if;
  else raise insufficient_privilege;
  end if;
  return 'true';
end $$;

revoke all on function public.hub_heart(text,jsonb,text) from public, anon, authenticated;
grant execute on function public.hub_heart(text,jsonb,text) to anon, authenticated;

insert into hub_internal.heart_phrases(ar,en) values
  ('خطوة صغيرة اليوم تصنع فرقًا غدًا.','A small step today can make a difference tomorrow.'),
  ('أنتِ تتعلمين بطريقتكِ الخاصة، وهذا جميل.','You are learning in your own way, and that is beautiful.'),
  ('محاولتكِ اليوم تستحق التقدير.','The effort you made today deserves recognition.'),
  ('امنحي نفسكِ وقتًا لتتعلمي.','Give yourself time to learn.'),
  ('الأسئلة بداية الفهم.','Questions are the beginning of understanding.'),
  ('صوتكِ يستحق أن يُسمع.','Your voice is worth hearing.'),
  ('خذي نفسًا هادئًا، ثم ابدئي بخطوة واحدة.','Take a calm breath, then begin with one step.'),
  ('تستطيعين طلب المساعدة في أي وقت.','You can ask for help whenever you need it.'),
  ('كل كلمة جديدة توسّع عالمكِ.','Every new word makes your world a little bigger.'),
  ('احتفلي بما أتقنتِه، ولو كان شيئًا صغيرًا.','Celebrate what you have mastered, even if it feels small.'),
  ('الفضول يقودكِ إلى اكتشافات جميلة.','Curiosity can lead you to wonderful discoveries.'),
  ('تستحقين أن تعاملي نفسكِ بلطف.','You deserve to treat yourself with kindness.'),
  ('اليوم فرصة لتجربة طريقة مختلفة.','Today is a chance to try a different approach.'),
  ('تقدّمكِ له إيقاعه الخاص.','Your progress has its own pace.'),
  ('ما يصعب اليوم قد يصبح أسهل بالممارسة.','What feels hard today may get easier with practice.'),
  ('يمكنكِ البدء بسؤال واحد.','You can start with just one question.'),
  ('التعلّم يحتاج صبرًا، وأنتِ تكتسبينه خطوة خطوة.','Learning takes patience, and you are building it step by step.'),
  ('أفكاركِ جديرة بالاهتمام.','Your ideas deserve attention.'),
  ('يسعدني أن أراكِ تجرّبين.','I am glad to see you giving it a try.'),
  ('ثقي بأن كل تدريب يضيف إلى مهارتكِ.','Trust that every practice session builds your skills.'),
  ('الراحة جزء من التقدّم.','Rest is a part of progress.'),
  ('ابدئي بما تعرفين، واكتشفي الباقي على مهل.','Start with what you know and explore the rest at your own pace.'),
  ('يمكنكِ أن تكوني شجاعة وتشعري بالتردد في الوقت نفسه.','You can be brave and still feel unsure.'),
  ('تذكّري أول مهارة تعلّمتِها بفخر.','Remember the first skill you were proud to learn.'),
  ('تعلّم لغة يفتح لكِ أبوابًا جديدة.','Learning a language opens new doors for you.'),
  ('ابتسامة لنفسكِ بداية لطيفة لليوم.','A smile for yourself is a gentle way to start the day.'),
  ('أحيانًا يكون أفضل إنجاز هو الاستمرار.','Sometimes the best achievement is simply keeping going.'),
  ('سؤالكِ قد يساعد زميلة كانت تتساءل مثلكِ.','Your question might help someone who was wondering the same thing.'),
  ('اكتبي فكرة تحبينها وابدئي منها.','Write down an idea you like and start there.'),
  ('لديكِ مساحة لتجربة أفكار جديدة.','You have room to explore new ideas.'),
  ('تدرّبي دون استعجال، واتركي لمهارتكِ وقتًا لتنمو.','Practice without rushing and give your skills time to grow.'),
  ('تذكّري أن الخطأ يبيّن لكِ أين تجرّبين من جديد.','A mistake can show you where to try again.'),
  ('يمكنكِ إعادة المحاولة بطريقة تناسبكِ.','You can try again in a way that works for you.'),
  ('ركّزي على الخطوة أمامكِ.','Focus on the step in front of you.'),
  ('تمنّي لنفسكِ يومًا لطيفًا.','Wish yourself a gentle day.'),
  ('تجاربكِ تمنح كلماتكِ معنى خاصًا.','Your experiences give your words a meaning of their own.'),
  ('كل جملة تكتبينها تمنحكِ فرصة للتعبير.','Each sentence you write is a chance to express yourself.'),
  ('التقدّم يظهر أحيانًا في التفاصيل الصغيرة.','Progress sometimes shows up in small details.'),
  ('يمكنكِ أن تتحدّثي حتى لو كانت الجملة قصيرة.','A short sentence is enough to start speaking.'),
  ('أنتِ تضيفين شيئًا جميلًا بوجودكِ.','Your presence brings something good to this space.'),
  ('استمعي لنفسكِ كما تستمعين لصديقة تحبينها.','Listen to yourself the way you would listen to a dear friend.'),
  ('الأيام الصعبة تستحق منكِ مزيدًا من اللطف.','On difficult days, give yourself a little extra kindness.'),
  ('اقرئي جملة واحدة بتركيز، ثم واصلي.','Read one sentence with care, then keep going.'),
  ('اقتربي من التحدّي بفضول.','Meet the challenge with curiosity.'),
  ('كل إجابة جديدة فرصة لفهم شيء آخر.','Each new answer is a chance to understand something else.'),
  ('من الجميل أن تلاحظي كيف تتحسّنين.','It is lovely to notice how you are improving.'),
  ('حاولي وضع هدف صغير يناسب يومكِ.','Choose a small goal that fits your day.'),
  ('خاطري بطرح فكرة ترغبين في مشاركتها.','Take a chance on sharing an idea you care about.'),
  ('تستطيعين التوقّف قليلًا والعودة بطاقة جديدة.','You can pause and come back with fresh energy.'),
  ('خطواتكِ الأولى تستحق الاحتفال.','Your first steps are worth celebrating.'),
  ('تقديركِ لنفسكِ يساعدكِ في التعلّم.','Appreciating yourself can help you learn.'),
  ('اسألي عمّا تريدين فهمه أكثر.','Ask about something you want to understand better.'),
  ('بكل محاولة تكتشفين ما يناسبكِ.','Each attempt helps you discover what works for you.'),
  ('يكفي اليوم أن تتقدّمي بقدر استطاعتكِ.','Today, moving forward as much as you can is enough.'),
  ('المثابرة تكبر بالتدريب.','Persistence grows with practice.'),
  ('التفكير الهادئ يمنح الأفكار مساحة.','Quiet thinking gives ideas room to grow.'),
  ('استمتعي بلحظة اكتشاف معنى جديد.','Enjoy the moment when a new meaning clicks.'),
  ('اختاري كلمة تودّين استخدامها اليوم.','Choose a word you would like to use today.'),
  ('امنحي إنجازكِ الصغير اسمًا وتذكّريه.','Name one small achievement and remember it.'),
  ('يمكنكِ الكتابة بطريقتكِ ثم مراجعتها.','Write it your way first, then revise it.'),
  ('كوني صبورة مع ما تتعلمينه لأول مرة.','Be patient with what you are learning for the first time.'),
  ('كل قراءة تضيف فكرة إلى حصيلتكِ.','Every reading adds an idea to what you know.'),
  ('عندما تحتارين، قسّمي المهمة إلى خطوات.','When you feel stuck, break the task into steps.'),
  ('لديكِ من الوقت ما يكفي لتتدرّبي من جديد.','You can make time to practice again.'),
  ('من حقكِ أن تعبّري عن حاجتكِ للدعم.','You are welcome to say when you need support.'),
  ('هناك متعة في ملاحظة شيء فهمتِه أخيرًا.','There is joy in finally understanding something.'),
  ('جرّبي التحدّث مع نفسكِ بجملة إنجليزية.','Try saying an English sentence to yourself.'),
  ('كلماتكِ قادرة على نشر التشجيع.','Your words can encourage others.'),
  ('احفظي ذكرى صغيرة من يوم تعلّمتِ فيه شيئًا جديدًا.','Keep a small memory of a day you learned something new.'),
  ('يمكن لفكرة بسيطة أن تصبح بداية جميلة.','A simple idea can be a lovely beginning.'),
  ('تابعي ما يثير اهتمامكِ.','Follow what sparks your interest.'),
  ('مشاركتكِ تضيف إلى نقاش الصف.','Your contribution adds something to the class conversation.'),
  ('جرّبي أن تشرحي ما فهمتِه بكلماتكِ.','Try explaining what you understood in your own words.'),
  ('يمكنكِ أن تبدئي مرة أخرى.','You can begin again.'),
  ('كل تدريب يساعدكِ على معرفة نقاط قوّتكِ.','Practice helps you discover your strengths.'),
  ('اختاري وقتًا قصيرًا تراجعين فيه ما تعلّمتِه.','Set aside a short moment to review what you learned.'),
  ('اسألي نفسكِ عمّا نجح معكِ اليوم.','Ask yourself what worked well for you today.'),
  ('اسمحي لنفسكِ بأن تتعلّم من المحاولة.','Let yourself learn from the attempt.'),
  ('الصدق في التعبير يجعل كلماتكِ أقرب.','Honest expression makes your words feel closer.'),
  ('يمكنكِ زيادة ثقتكِ بالممارسة الهادئة.','Gentle practice can build your confidence.'),
  ('هناك أكثر من طريقة لفهم الفكرة نفسها.','There is more than one way to understand the same idea.'),
  ('ركّزي على معنى واحد تريدين تذكّره.','Focus on one idea you want to remember.'),
  ('اختاري أن تكوني مشجّعة لنفسكِ اليوم.','Choose to be your own encourager today.'),
  ('اقرئي ما يثير فضولكِ.','Read something that makes you curious.'),
  ('عندما تلاحظين تقدّمكِ، ابتسمي له.','When you notice your progress, smile at it.'),
  ('لا يلزم أن تعرفي كل الإجابات حتى تشاركي.','You can participate without knowing every answer.'),
  ('حاولي مرة أخرى حين تشعرين أنكِ مستعدّة.','Try again when you feel ready.'),
  ('أنتِ تتعلّمين كيف تتعلّمين، وهذه مهارة قيّمة.','You are learning how to learn, and that is valuable.'),
  ('ما تتعلّمينه اليوم قد يساعدكِ في موقف جديد.','What you learn today may help you in a new situation.'),
  ('فكّري في سؤال يستحق أن تبحثي عن إجابته.','Think of a question worth exploring.'),
  ('أضيفي شيئًا لطيفًا إلى يومكِ.','Add something kind to your day.'),
  ('كلما راجعتِ بلطف، صار التعلّم أوضح.','Reviewing gently can make learning clearer.'),
  ('يمكنكِ أن تفخري بمجهودكِ قبل معرفة النتيجة.','You can be proud of your effort before you know the result.'),
  ('في كل مرة تشاركين، تمنحين نفسكِ فرصة للنمو.','Every time you participate, you give yourself a chance to grow.'),
  ('خصّصي لحظة لما تعلّمتِه عن نفسكِ.','Take a moment to notice what you learned about yourself.'),
  ('اختاري مهمة واحدة وامنحيها اهتمامكِ.','Choose one task and give it your attention.'),
  ('كلمات التشجيع تغيّر نبرة اليوم.','Encouraging words can change the tone of a day.'),
  ('جرّبي أن تبدئي بما تستمتعين بتعلّمه.','Try starting with something you enjoy learning.'),
  ('أنا فخورة بكل خطوة تخطينها نحو هدفكِ.','I am proud of every step you take toward your goal.'),
  ('شيء جميل ينتظركِ عندما تمنحين الفضول فرصة.','Something wonderful can happen when you give curiosity a chance.');
