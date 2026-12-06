const categories={thanks:'💗 شكر وامتنان',love:'🌷 رسالة محبة',achievement:'✨ شعور بالإنجاز',
  heart:'🦋 كلمات من القلب',support:'🤍 أحتاج إلى تشجيع',feelings:'🌈 مشاعري اليوم',idea:'💡 أمنية أو اقتراح'};
const templates=['فخورة بكِ وبجهودكِ. 💗','كلماتك أسعدت قلبي. 🌷','أثق بقدراتك، استمري في التألق. ✨',
  'أنتِ مميزة بطريقتك. 🦋','أنا هنا لدعمك وتشجيعك. 🤍','I believe in you. Keep shining!',
  'Your progress makes me proud.','You are capable of amazing things.'];
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const opts=entries=>entries.map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join('');
const scene='<div class="heart-scene" aria-hidden="true"><span class="heart-star">✦</span><span class="heart-float">♥</span><span class="heart-mascot"></span></div>';
const quote=message=>message?`<blockquote>${esc(message.ar)}<br><span lang="en" dir="ltr">${esc(message.en)}</span></blockquote>`:'';
const date=value=>new Intl.DateTimeFormat('ar-SA',{dateStyle:'medium',timeZone:'Asia/Riyadh'}).format(new Date(value));
const signature='<small>بكل حب، معلمتك حكيمة المطيري</small>';
const fail=(status,error)=>{status.classList.remove('heart-celebrate');status.textContent=error?.message||'تعذّر إكمال الطلب. أعيدي المحاولة لاحقًا.'};

function watch(root,rpc,show){
  let last;
  let pending=false;
  async function refresh(){
    if(!root.isConnected||pending||document.hidden)return;
    pending=true;
    try{
      const value=await rpc('status');
      const snapshot=JSON.stringify(value);
      if(root.isConnected&&value&&snapshot!==last){last=snapshot;show(value);}
    }catch{ /* Keep the existing view available during a connection interruption. */ }
    finally{pending=false}
  }
  const timer=setInterval(()=>{
    if(root.isConnected)void refresh();
    else clearInterval(timer);
  },25000);
  void refresh();
  return refresh;
}

export function heartTeacherBadge(tile,rpc){
  const badge=document.createElement('span');
  badge.className='heart-badge';
  badge.hidden=true;
  badge.setAttribute('aria-live','polite');
  tile.append(badge);
  watch(tile,rpc,({unread})=>{
    badge.hidden=!unread;
    badge.textContent=unread?`💌 ${unread} غير مقروءة`:'';
  });
}

export function mountStudentHeart(welcome,root,rpc,student,openHeart){
  const first=String(student.full_name||student.name||'').trim().split(/\s+/u)[0];
  welcome.innerHTML=`<div><small>رسالة السعادة اليومية · Daily Positive Message</small>
    <h3>مرحبًا ${esc(first||'بكِ')} 🌷</h3>${student.class_name?`<p>${esc(student.class_name)}</p>`:''}<div data-heart-daily></div>${signature}
    <p><button type="button" class="action secondary heart-badge" data-heart-note hidden></button></p>
    </div>${scene}`;
  root.innerHTML=`<div class="heart-hero"><div><h3>💌 من القلب إلى القلب</h3>
    <p>مساحة صغيرة لمشاعر كبيرة.</p><p lang="en" dir="ltr">A Little Space for Big Feelings.</p>
    <div data-heart-daily></div></div>${scene}</div>
    <div class="heart-glass"><h4>ماذا تودين أن تقولي لمعلمتك اليوم؟</h4>
      <form data-heart-letter>
        <fieldset class="heart-grid"><legend>نوع الرسالة</legend>
          ${Object.entries(categories).map(([id,name])=>`<label><input type="radio" name="category" value="${id}" required>${name}</label>`).join('')}
        </fieldset>
        <label>رسالتكِ بالعربية أو الإنجليزية<textarea name="body" dir="auto" maxlength="1500" required></textarea></label>
        <fieldset class="heart-grid"><legend>طريقة الإرسال</legend>
          <label><input type="radio" name="mode" value="named" required>إرسال الرسالة باسمي</label>
          <label><input type="radio" name="mode" value="anonymous" required>إرسال الرسالة دون إظهار اسمي</label>
        </fieldset>
        <p>الرسائل خاصة ولا تدخل في تقييمكِ أو درجاتكِ. الرسائل دون اسم لا يمكن الرد عليها بشكل فردي.</p>
        <p>للمساعدة العاجلة، توجّهي مباشرةً للمرشدة الطلابية أو لشخص بالغ موثوق. هذا القسم للرسائل الوجدانية وليس قناةً للطوارئ.</p>
        <button type="submit" class="action">أرسلي رسالتك بحب 💌</button>
        <p role="status" data-heart-send-status></p>
      </form>
    </div>
    <div class="heart-glass"><button type="button" class="action secondary" data-heart-inbox>💌 رسائل معلمتي</button>
      <div aria-live="polite" data-heart-replies></div></div>`;
  const note=welcome.querySelector('[data-heart-note]');
  const inbox=root.querySelector('[data-heart-inbox]');
  const replies=root.querySelector('[data-heart-replies]');
  const refresh=watch(welcome,rpc,({daily,unread})=>{
    welcome.querySelector('[data-heart-daily]').innerHTML=quote(daily);
    root.querySelector('[data-heart-daily]').innerHTML=quote(daily);
    inbox.textContent=unread?`💌 رسائل معلمتي · ${unread} جديدة`:'💌 رسائل معلمتي';
    note.hidden=!unread;
    note.textContent=`💌 رسائل جديدة من معلمتكِ · ${unread}`;
  });
  note.onclick=()=>{openHeart();inbox.click();inbox.focus()};
  inbox.onclick=async()=>{
    inbox.disabled=true;
    replies.textContent='جارٍ فتح الرسائل…';
    try{
      const messages=await rpc('student_inbox');
      if(!replies.isConnected)return;
      replies.innerHTML=messages?.length?messages.map(x=>`<article class="heart-glass">
        <small>${x.is_reply?'ردّ من معلمتكِ':'رسالة تشجيعية'} · ${date(x.sent_at)}</small>
        <p class="heart-text" dir="auto">${esc(x.body)}</p></article>`).join(''):'<p>لا توجد رسائل حتى الآن.</p>';
      void refresh();
    }catch(error){fail(replies,error)}
    finally{inbox.disabled=false}
  };
  const form=root.querySelector('[data-heart-letter]');
  const status=root.querySelector('[data-heart-send-status]');
  let requestId;
  form.oninput=()=>{requestId=null;status.textContent='';status.classList.remove('heart-celebrate')};
  form.onsubmit=async e=>{
    e.preventDefault();
    const submit=e.submitter;
    submit.disabled=true;
    requestId??=crypto.randomUUID();
    const data=new FormData(form);
    try{
      await rpc('send_letter',{request_id:requestId,category:data.get('category'),body:data.get('body'),
        anonymous:data.get('mode')==='anonymous'});
      if(!form.isConnected)return;
      form.reset();
      requestId=null;
      status.classList.add('heart-celebrate');
      status.textContent='💗 💌 وصلت رسالتك إلى معلمتك، شكرًا لأنك شاركتِ مشاعرك معنا';
    }catch(error){if(form.isConnected)fail(status,error)}
    finally{submit.disabled=false}
  };
}

function composer(label){
  return `<label>ردّ جاهز <select data-heart-template><option value="">اختاري عبارة</option>${opts(templates.map(x=>[x,x]))}</select></label>
    <label>${label}<textarea name="body" maxlength="1500" dir="auto" required></textarea></label>`;
}

export function mountTeacherHeart(root,rpc){
  root.innerHTML=`<div class="heart-hero"><div><h3>💌 رسائل من القلب</h3>
    <p>مساحة صغيرة لمشاعر كبيرة.</p><p lang="en" dir="ltr">A Little Space for Big Feelings.</p>
    <span data-heart-unread class="heart-badge" aria-live="polite" hidden></span></div>${scene}</div>
    <p role="status" data-heart-admin-status></p>
    <form class="heart-filters" data-heart-filters>
      <label>الرسائل <select name="archived"><option value="false">الواردة</option><option value="true">الأرشيف</option></select></label>
      <label>النوع <select name="category"><option value="">الكل</option>${opts(Object.entries(categories))}</select></label>
      <label>الفصل <select name="class"><option value="">الكل</option></select></label>
      <label>التاريخ <input type="date" name="date"></label>
      <button type="submit" class="action secondary">تحديث الرسائل</button>
    </form>
    <div data-heart-stats></div><div data-heart-list></div>
    <details class="heart-glass"><summary>إرسال رسالة تشجيعية</summary>
      <form data-heart-encourage>
        <label>إلى <select name="audience"><option value="student">طالبة محددة</option><option value="class">فصل محدد</option><option value="all">جميع الطالبات</option></select></label>
        <label data-heart-target>المستلمة <select name="target" required></select></label>
        ${composer('الرسالة')}
        <button type="submit" class="action">إرسال التشجيع</button>
      </form>
    </details>
    <details class="heart-glass" data-heart-library><summary>عبارات السعادة اليومية</summary>
      <form data-heart-phrase>
        <label>العبارة <select name="phrase"><option value="">إضافة عبارة جديدة</option></select></label>
        <label>بالعربية <textarea name="ar" maxlength="400" required></textarea></label>
        <label>بالإنجليزية <textarea name="en" maxlength="400" lang="en" dir="ltr" required></textarea></label>
        <button type="submit" class="action">حفظ العبارة</button>
      </form>
    </details>`;
  const find=(key,node=root)=>node.querySelector(`[data-heart-${key}]`);
  const status=find('admin-status');
  const filters=find('filters');
  const list=find('list');
  const outreach=find('encourage');
  const refresh=watch(root,rpc,({unread})=>{
    const badge=find('unread');
    badge.hidden=false;
    badge.textContent=`💌 ${unread} غير مقروءة`;
  });
  let pupils=[],classes=[],page=0,generation=0;
  function audience(){
    const kind=outreach.elements.audience.value;
    const target=outreach.elements.target;
    find('target').hidden=kind==='all';
    target.required=kind!=='all';
    target.innerHTML='<option value="">اختاري</option>'+opts(kind==='class'?
      classes.map(x=>[x.id,x.name]):pupils.map(x=>[x.id,x.name+' · '+x.class]));
  }
  function fillTemplate(form){
    find('template',form).onchange=e=>{if(e.target.value)form.elements.body.value=e.target.value};
  }
  fillTemplate(outreach);
  outreach.elements.audience.onchange=audience;
  async function execute(control,operation,data,done){
    control.disabled=true;
    try{await rpc(operation,data);if(root.isConnected){if(done)await done();status.textContent='تم الحفظ.';void refresh()}}
    catch(error){if(root.isConnected)fail(status,error)}
    finally{control.disabled=false}
  }
  outreach.onsubmit=e=>{
    e.preventDefault();
    const {audience:group,target,body}=Object.fromEntries(new FormData(outreach));
    if(group==='all'&&!confirm('إرسال هذه الرسالة إلى جميع الطالبات؟'))return;
    void execute(e.submitter,'encourage',{audience:group,target,body},()=>{outreach.reset();audience()});
  };
  const phrase=find('phrase');
  let phrases=null;
  async function loadPhrases(){
    phrases=await rpc('phrases');
    phrase.elements.phrase.innerHTML='<option value="">إضافة عبارة جديدة</option>'+opts(phrases.map(x=>[x.id,x.ar]));
  }
  find('library').ontoggle=()=>{if(find('library').open&&!phrases)void loadPhrases().catch(e=>fail(status,e))};
  phrase.elements.phrase.onchange=e=>{
    const selected=phrases?.find(x=>String(x.id)===e.target.value);
    phrase.elements.ar.value=selected?.ar||'';
    phrase.elements.en.value=selected?.en||'';
  };
  phrase.onsubmit=e=>{
    e.preventDefault();
    const id=phrase.elements.phrase.value;
    void execute(e.submitter,'save_phrase',{id:id||null,ar:phrase.elements.ar.value,en:phrase.elements.en.value},async()=>{
      await loadPhrases();
      phrase.elements.phrase.value=id;
      if(!id)phrase.reset();
    });
  };
  let haveList=false;
  async function load(){
    const serial=++generation;
    try{
      const query=Object.fromEntries(new FormData(filters));
      query.page=page;
      const data=await rpc('teacher_inbox',query);
      if(!root.isConnected||serial!==generation)return;
      if(!haveList){
        haveList=true;
        pupils=data.students;
        classes=data.classes;
        filters.elements.class.innerHTML='<option value="">الكل</option>'+opts(classes.map(x=>[x.id,x.name]));
        audience();
      }
      find('stats').innerHTML='<details class="heart-glass"><summary>إحصاءات أنواع المشاعر</summary><ul>'+
        Object.entries(categories).map(([id,label])=>`<li>${label} · ${esc(data.stats[id]||0)}</li>`).join('')+'</ul></details>';
      list.innerHTML=data.letters.length?data.letters.slice(0,25).map(x=>`<details class="heart-glass" data-letter="${esc(x.id)}">
        <summary>💌 ${categories[x.category]} · ${esc(x.name||'دون اسم')} · ${date(x.sent_day)}
        ${x.seen?'':' <span class="heart-badge" data-heart-new>جديدة</span>'}</summary>
        ${x.class_name?`<p>${esc(x.class_name)}</p>`:''}<p class="heart-text" dir="auto">${esc(x.body)}</p>
        ${x.replies.map(reply=>`<p class="heart-text" dir="auto">↪ ${esc(reply)}</p>`).join('')}
        ${x.replyable?`<form data-heart-reply>${composer('ردّ المعلمة')}<button type="submit" class="action">إرسال الرد</button></form>`:''}
        <div class="heart-actions"><button type="button" class="action secondary" data-heart-move>${x.archived?'إعادة إلى الواردة':'أرشفة'}</button>
          <button type="button" class="action secondary" data-heart-remove>حذف</button></div>
        </details>`).join(''):'<p>لا توجد رسائل مطابقة.</p>';
      for(const card of list.querySelectorAll('[data-letter]')){
        const id=card.dataset.letter;
        card.ontoggle=async()=>{
          const marker=find('new',card);
          if(!card.open||!marker)return;
          try{await rpc('mark_read',{id});marker.remove();void refresh()}
          catch(error){fail(status,error)}
        };
        find('move',card).onclick=e=>void execute(e.currentTarget,query.archived==='true'?'restore':'archive',{id},load);
        find('remove',card).onclick=e=>{
          if(confirm('حذف هذه الرسالة نهائيًا؟'))void execute(e.currentTarget,'delete',{id},load);
        };
        const reply=find('reply',card);
        if(reply){
          fillTemplate(reply);
          reply.onsubmit=e=>{
            e.preventDefault();
            void execute(e.submitter,'reply',{id,body:reply.elements.body.value},load);
          };
        }
      }
      if(page||data.letters.length>25){
        const controls=document.createElement('div');
        controls.className='heart-actions';
        controls.innerHTML=`<button type="button" class="action secondary" ${page?'':'disabled'}>السابق</button>
          <span>${page+1}</span><button type="button" class="action secondary" ${data.letters.length>25?'':'disabled'}>التالي</button>`;
        controls.firstElementChild.onclick=()=>{page--;void load()};
        controls.lastElementChild.onclick=()=>{page++;void load()};
        list.append(controls);
      }
    }catch(error){if(root.isConnected&&serial===generation)fail(status,error)}
  }
  filters.onsubmit=e=>{e.preventDefault();page=0;void load()};
  filters.onchange=()=>{page=0;void load()};
  void load();
}
