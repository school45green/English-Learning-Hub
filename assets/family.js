export const togetherSection=['💌','معًا من أجل ابنتنا | Together for Her Success'];
export const familyMailSection=['✉️','رسائل أولياء الأمور'];
const phrases=[
  'بدعمكِ وتشجيعكِ، تصنع ابنتكِ خطواتها نحو النجاح.',
  'كلمة تشجيع صادقة منكِ قد تبقى مع ابنتكِ طوال يومها.',
  'حين تحتفلين بخطوة صغيرة، تمنحين ابنتكِ شجاعة الخطوة التالية.',
  'اسألي ابنتكِ عما استمتعت بتعلّمه اليوم، واستمعي إلى قصتها.',
  'وقت قصير تقضينه معها اليوم يصنع ذكرى جميلة في رحلتها.',
  'تقديركِ لمحاولاتها يعينها على المثابرة حين تتعثر.',
  'صبركِ يترك لها مساحة للتعلّم بطريقتها وسرعتها.',
  'اهتمامكِ بما تتعلمه يساعدها على اكتشاف ما تحب.',
  'شاركيها فرحة الإنجاز، وذكّريها كم بذلت لتصل إليه.',
  'ثقتكِ بقدراتها تساعدها على أن تثق بنفسها.',
  'رسالة لطيفة منكِ تذكّر ابنتكِ بأنكِ إلى جانبها.',
  'استماعكِ لأسئلتها يدعم فضولها ورغبتها في التعلّم.',
  'احتفي بمثابرتها اليوم؛ فالمهارات تنمو بالممارسة.',
  'التعاون بين البيت والمدرسة يجعل طريق ابنتكِ أيسر.'
];
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const options=items=>items.map(([value,label])=>`<option value="${esc(value)}">${esc(label)}</option>`).join('');
const date=value=>value?new Intl.DateTimeFormat('ar-SA',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Riyadh'}).format(new Date(value)):'';
const daily=()=>phrases[Math.floor((Date.now()+3*3600000)/86400000)%phrases.length];
const errorText=error=>error?.message||'تعذّر إكمال الطلب. أعيدي المحاولة لاحقًا.';
export function familyHero(student){
  return `<div class="family-welcome"><div><h3>أهلًا بكِ، شريكتنا في رحلة التميز 🌷</h3>
    <p><strong>${esc(student.name)}</strong></p>
    <p>${[student.grade_level,student.class_name,student.course].filter(Boolean).map(esc).join(' · ')}</p>
    <blockquote>${daily()}</blockquote>
    <p><button type="button" class="action secondary" data-family-notify aria-live="polite" hidden></button></p>
    </div><img src="./assets/family-mother-daughter.webp" alt="" width="440" height="300"></div>`;
}
export const familyFooter=`<footer class="family-signature">
  <strong>معًا نصنع التميز، وبشراكتنا تزهر إنجازات بناتنا</strong><br>
  مع تحيات معلمة اللغة الإنجليزية<br>حكيمة المطيري<br>الثانوية الخامسة والأربعون</footer>`;
function watch(root,rpc,show){
  let pending=false;
  async function refresh(){
    if(!root.isConnected||document.hidden||pending)return;
    pending=true;
    try{
      const value=await rpc('status');
      if(root.isConnected&&value)show(Number(value.unread));
    }catch{ /* The rest of the portal stays available during a connection interruption. */ }
    finally{pending=false}
  }
  const timer=setInterval(()=>root.isConnected?void refresh():clearInterval(timer),25000);
  void refresh();
  return refresh;
}
export function familyTeacherBadge(tile,rpc){
  const badge=document.createElement('span');
  badge.className='family-notice';
  badge.hidden=true;
  badge.setAttribute('aria-live','polite');
  tile.append(badge);
  watch(tile,rpc,n=>{badge.hidden=!n;badge.textContent=n?`💌 ${n} جديدة`:''});
}
function pagination(root,page,more,show){
  if(!page&&!more)return;
  const controls=document.createElement('div');
  controls.className='family-actions';
  controls.innerHTML=`<button type="button" class="action secondary" ${page?'':'disabled'}>السابق</button>
    <span>${page+1}</span><button type="button" class="action secondary" ${more?'':'disabled'}>التالي</button>`;
  controls.firstElementChild.onclick=()=>show(page-1);
  controls.lastElementChild.onclick=()=>show(page+1);
  root.append(controls);
}
export function mountFamilyMail(root,rpc,student,tile,alert){
  root.innerHTML=`<div class="family-glass"><h4>لأن تعاوننا سر نجاح ابنتنا.</h4>
    <p><strong>${esc(student.name)}</strong> · ${esc(student.class_name)}</p>
    <p>إذا كان رمز الطالبة مشتركًا، يمكن لمن يعرفه الدخول إلى بوابة الأسرة وقراءة المراسلات، بما في ذلك الطالبة.</p>
    <form data-family-send><label>رسالتكِ إلى المعلمة<textarea name="body" dir="auto" maxlength="1000" required></textarea></label>
    <button class="action" type="submit">إرسال الرسالة</button></form><p role="status" data-family-status></p></div>
    <div class="family-glass"><h4>الرسائل السابقة وردود المعلمة</h4>
    <button type="button" class="action secondary" data-family-reload>تحديث الرسائل</button><div data-family-list></div></div>`;
  const form=root.querySelector('[data-family-send]');
  const list=root.querySelector('[data-family-list]');
  const status=root.querySelector('[data-family-status]');
  const badge=document.createElement('span');
  badge.className='family-notice';
  badge.hidden=true;
  tile.append(badge);
  let requestId,serial=0;
  const refresh=watch(root,rpc,n=>{
    alert.hidden=badge.hidden=!n;
    alert.textContent=n?`💌 رسائل جديدة من المعلمة · ${n}`:'';
    badge.textContent=n?`${n} جديدة`:'';
  });
  async function load(page=0){
    const generation=++serial;
    list.textContent='جارٍ تحميل الرسائل…';
    try{
      const rows=await rpc('inbox',{page});
      if(!root.isConnected||generation!==serial)return;
      if(!rows){list.textContent='انتهت الجلسة. سجّلي الدخول مجددًا لعرض الرسائل.';return}
      list.innerHTML=rows.length?rows.slice(0,25).map(x=>`<article class="family-glass">
        <small>${x.sender==='teacher'?'من المعلمة':'رسالتكِ'} · ${date(x.created_at)}</small>
        <p class="family-message" dir="auto">${esc(x.message)}</p>
        ${x.teacher_reply?`<p><strong>رد المعلمة</strong> · <small>${date(x.replied_at)}</small></p>
          <p class="family-message" dir="auto">${esc(x.teacher_reply)}</p>`:''}</article>`).join(''):'<p>لا توجد رسائل حتى الآن.</p>';
      pagination(list,page,rows.length>25,load);
      void refresh();
    }catch(error){if(root.isConnected&&generation===serial)list.textContent=errorText(error)}
  }
  alert.onclick=()=>tile.click();
  tile.addEventListener('click',()=>void load());
  root.querySelector('[data-family-reload]').onclick=()=>void load();
  form.oninput=()=>{requestId=null;status.textContent=''};
  form.onsubmit=async e=>{
    e.preventDefault();
    const button=e.submitter;
    button.disabled=true;
    requestId??=crypto.randomUUID();
    try{
      const saved=await rpc('send',{request_id:requestId,body:form.elements.body.value});
      if(!root.isConnected)return;
      if(!saved){status.textContent='انتهت الجلسة. سجّلي الدخول مجددًا.';return}
      form.reset();
      requestId=null;
      status.textContent='تم إرسال رسالتك بنجاح، شكرًا لتواصلكِ واهتمامكِ';
      await load();
    }catch(error){if(root.isConnected)status.textContent=errorText(error)}
    finally{button.disabled=false}
  };
}

export function mountTeacherFamilyMail(root,rpc){
  root.innerHTML=`<div class="family-glass"><h4>رسائل أولياء الأمور</h4><span class="family-notice" data-family-count aria-live="polite"></span>
    <form class="family-actions" data-family-filter>
      <label>بحث <input type="search" name="search" placeholder="اسم أو كلمة من الرسالة" maxlength="100"></label>
      <label>الفصل <select name="class"><option value="">جميع الفصول</option></select></label>
      <label>الصندوق <select name="archived"><option value="false">الرسائل</option><option value="true">الأرشيف</option></select></label>
      <button class="action secondary" type="submit">بحث وتحديث</button>
    </form><p role="status" data-family-status></p></div>
    <details class="family-glass"><summary>إرسال رسالة إلى الأسر</summary><form data-family-announcement>
      <label>إلى <select name="audience"><option value="student">أسرة طالبة</option><option value="class">أسر فصل</option><option value="all">جميع الأسر</option></select></label>
      <label data-family-target>المستلم <select name="target" required></select></label>
      <label>الرسالة<textarea name="body" maxlength="1000" dir="auto" required></textarea></label>
      <button class="action" type="submit">إرسال الرسالة للأسر</button>
    </form></details><div data-family-list></div>`;
  const find=(suffix,node=root)=>node.querySelector(`[data-family-${suffix}]`);
  const status=find('status'),list=find('list'),filter=find('filter'),outreach=find('announcement');
  const refresh=watch(root,rpc,n=>{find('count').textContent=`💌 ${n} غير مقروءة`});
  let page=0,serial=0,people,classes;
  function updateAudience(){
    const group=outreach.elements.audience.value;
    const target=outreach.elements.target;
    find('target').hidden=group==='all';
    target.disabled=group==='all';
    target.required=group!=='all';
    target.innerHTML='<option value="">اختاري</option>'+options(group==='class'?
      classes.map(x=>[x.id,x.name]):people.map(x=>[x.id,x.name+' · '+x.class_name]));
  }
  async function execute(button,action,data,done){
    button.disabled=true;
    try{
      await rpc(action,data);
      if(root.isConnected){if(done)await done();status.textContent='تم الحفظ.';void refresh();}
    }catch(error){if(root.isConnected)status.textContent=errorText(error)}
    finally{button.disabled=false}
  }
  async function load(){
    const generation=++serial;
    try{
      const data=await rpc('teacher_inbox',{...Object.fromEntries(new FormData(filter)),page});
      if(!root.isConnected||generation!==serial)return;
      if(!people){
        people=data.students;
        classes=data.classes;
        filter.elements.class.innerHTML='<option value="">جميع الفصول</option>'+options(classes.map(x=>[x.id,x.name]));
        updateAudience();
      }
      list.innerHTML=data.messages.length?data.messages.slice(0,25).map(x=>`<details class="family-glass" data-family-message="${esc(x.id)}">
        <summary>${x.sender==='teacher'?'↗ من المعلمة إلى الأسرة':'✉️ من الأسرة'} · ${esc(x.full_name)} · ${esc(x.class_name)}
          · ${date(x.created_at)} ${x.sender==='family'&&!x.teacher_seen_at?'<span class="family-notice" data-family-new>جديدة</span>':''}</summary>
        <p class="family-message" dir="auto">${esc(x.message)}</p>
        ${x.teacher_reply?`<p class="family-message" dir="auto"><strong>ردّ المعلمة:</strong> ${esc(x.teacher_reply)}</p>`:''}
        ${x.sender==='family'&&x.available?`<form data-family-reply><label>الرد على الأسرة
          <textarea name="body" dir="auto" maxlength="1000" required>${esc(x.teacher_reply)}</textarea></label>
          <button class="action" type="submit">إرسال الرد</button></form>`:''}
        <button type="button" class="action secondary" data-family-archive>${x.archived_at?'إعادة إلى الصندوق':'أرشفة'}</button>
      </details>`).join(''):'<p>لا توجد رسائل مطابقة.</p>';
      for(const card of list.querySelectorAll('[data-family-message]')){
        const id=card.dataset.familyMessage;
        card.ontoggle=async()=>{
          const unread=find('new',card);
          if(!card.open||!unread)return;
          try{await rpc('mark_read',{id});unread.remove();void refresh()}
          catch(error){status.textContent=errorText(error)}
        };
        find('archive',card).onclick=e=>void execute(e.currentTarget,filter.elements.archived.value==='true'?'restore':'archive',{id},load);
        const reply=find('reply',card);
        if(reply)reply.onsubmit=e=>{
          e.preventDefault();
          void execute(e.submitter,'reply',{id,body:reply.elements.body.value},load);
        };
      }
      pagination(list,page,data.messages.length>25,n=>{page=n;void load()});
    }catch(error){if(root.isConnected&&generation===serial)status.textContent=errorText(error)}
  }
  filter.onsubmit=e=>{e.preventDefault();page=0;void load()};
  filter.onchange=e=>{if(e.target.tagName==='SELECT'){page=0;void load()}};
  outreach.elements.audience.onchange=updateAudience;
  outreach.onsubmit=e=>{
    e.preventDefault();
    const payload=Object.fromEntries(new FormData(outreach));
    if(payload.audience!=='student'&&!confirm('هل ترغبين في إرسال الرسالة إلى كل الأسر في المجموعة المحددة؟'))return;
    void execute(e.submitter,'announce',payload,async()=>{outreach.reset();updateAudience();await load()});
  };
  void load();
}
