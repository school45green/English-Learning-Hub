import {byStudentName,groupOptions,matchesStudent,tableMarkup} from './teacher-tables.js';
import {printPrivateTable,downloadWorkbook} from './spreadsheet.js';

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(label,action)=>`<button type="button" class="workbook-button" data-workbook="${action}">${label}</button>`;
const defaultImages=['sneakers','brand','detergent','shampoo','car'];
const unit6Images=['map-app','go-straight','turn-right','turn-left','directions'];
const mg1Images=['electric-shock','tingling-foot','finger-cut','fall-stairs','broken-nose','cut-finger','fractured-arm','sprained-ankle','poked-eye','burned-hand'];
const adviceImages=['advice-light','advice-choice','advice-exercise','advice-routine','advice-healthy'];
const adviceReadingUrl='https://sahl.io/sa/lesson/1951/أول-ثانوي/Mega-goal/Reading';
const adviceReading='The passage suggests choosing between cutting down gradually and taking a break from junk food. A small setback while eating with friends is no reason to abandon a plan. The author suggests looking at ingredients and marking appealing dishes on menus. Another idea is to list foods and ingredients you like at the supermarket. The text recommends declining a friend’s offer of junk food and choosing goals that are realistic and enjoyable.';
const referenceCards=[{position:6,title:'Writing',icon:'✍️'},{position:7,title:'Form, Meaning & Function',icon:'🎯'}];
const readingUrl='https://sahl.io/sa/lesson/1944/أول-ثانوي/Mega-goal/Reading';
const listeningContext='The skateboarder wore a helmet and knee pads and was safe. Both people working with the device received an electric shock. The people in the car wore seat belts and were uninjured. The woman was using a knife to open a can when she cut herself. The lesson identifies driver behavior as the main contributor to road accidents.';
const readingContext='The reading recounts eight unusual events. An eagle dropped a tortoise on Aeschylus. An ostrich ran through traffic near Abha. The textbook describes Manfredo Settala being struck by a meteorite and Ahmad Ali losing his son in a drowning accident. Other stories end in survival: a soldier fell back into his airplane seat, Bob Hail survived after both parachutes failed, Phil Lamattina escaped a racing crash, and Phineas Gage recovered after an iron bar pierced his head.';
const coverPath=new URL('./workbook/unit6-cover.webp',import.meta.url).href;
const imagePath=name=>new URL('./workbook/'+name+'.webp',import.meta.url).href;
const workbookTitle='الملزمة التفاعلية | Interactive Workbook';

export function workbookReport(rows=[],{teacher=false,groups=[]}={}){
  const root=document.createElement('div');
  root.className='workbook-report';
  const titles=['الطالبة','الفصل','الوحدة','الدرس','المحاولات','المكتملة','أفضل درجة','درجات المحاولات','حالة الدرس'];
  const classes=[...new Set([...groups.map(c=>c.name),...rows.map(r=>r.class_name)])];
  const pupils=[...new Map(rows.map(r=>[JSON.stringify([r.class_name,r.full_name]),r])).entries()];
  const pupilPicker=pupils.length>1?'<label>الطالبة <select data-pupil><option value="">الكل</option>'+
    pupils.map(([key,r])=>'<option value="'+escape(key)+'">'+escape(r.full_name+' — '+r.class_name)+'</option>').join('')+'</select></label>':'';
  root.innerHTML='<label>الشعبة <select data-class>'+groupOptions(classes.filter(Boolean).map(name=>({id:name,name})))+'</select></label>'+
    (teacher?'<label>بحث باسم الطالبة <input type="search" data-report-search></label>':'')+
    '<label>الدرس <select data-lesson-filter><option value="">الكل</option>'+[...new Map(rows.map(r=>[r.id||r.title,r.unit?'Unit '+r.unit+' · '+r.title:r.title]))].map(([id,title])=>'<option value="'+escape(id)+'">'+escape(title)+'</option>').join('')+'</select></label>'+
    pupilPicker+'<p data-summary></p><div data-table></div>'+button('طباعة / حفظ PDF','print')+button('Excel','excel');
  let data=[titles];
  const draw=()=>{
    const chosen=root.querySelector('[data-class]').value;
    const lesson=root.querySelector('[data-lesson-filter]').value;
    const pupil=root.querySelector('[data-pupil]')?.value;
    const search=root.querySelector('[data-report-search]')?.value||'';
    const visible=rows.filter(r=>matchesStudent(r.full_name,search)&&(!chosen||r.class_name===chosen)&&(!lesson||(r.id||r.title)===lesson)&&
      (!pupil||JSON.stringify([r.class_name,r.full_name])===pupil)).sort((a,b)=>byStudentName(a.full_name,b.full_name));
    const published=visible.filter(r=>r.published);
    const done=published.filter(r=>r.completed>0).length;
    root.querySelector('[data-summary]').textContent=visible.length?`الإنجاز ${done} من ${published.length} تكليفًا منشورًا (${published.length?Math.round(done*100/published.length):0}٪)`:'لا توجد نتائج متاحة.';
    data=[titles,...visible.map(r=>[r.full_name,r.class_name,r.unit,r.title,r.attempts,r.completed,r.best==null?'—':r.best+'٪',(r.scores||[]).map(n=>n+'٪').join('، ')||'—',r.published?'منشور':'مغلق'])];
    root.querySelector('[data-table]').innerHTML=tableMarkup(titles,data.slice(1));
  };
  for(const select of root.querySelectorAll('select'))select.onchange=draw;
  const search=root.querySelector('[data-report-search]');
  if(search)search.oninput=draw;
  draw();
  root.querySelector('[data-workbook=print]').onclick=()=>printPrivateTable(workbookTitle+' — تقرير الإنجاز',data);
  root.querySelector('[data-workbook=excel]').onclick=()=>downloadWorkbook('workbook-results.xlsx','الملزمة',data);
  return root;
}

function chime(audio){
  if(!audio||audio.state!=='running')return;
  try{
    const gain=audio.createGain();
    gain.gain.setValueAtTime(.12,audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.23);
    gain.connect(audio.destination);
    const tone=audio.createOscillator();
    tone.frequency.setValueAtTime(587.3,audio.currentTime);
    tone.frequency.setValueAtTime(783.99,audio.currentTime+.09);
    tone.connect(gain);tone.start();tone.stop(audio.currentTime+.24);
    tone.onended=()=>{tone.disconnect();gain.disconnect()};
  }catch{/* Sound is optional on browsers without audio access. */}
}

export function workbookLink(book,options){
  const entry=document.createElement('button');
  entry.type='button';entry.className='tile';entry.textContent='🛍️ '+workbookTitle;
  entry.dataset.journeyBook=book.id;
  entry.onclick=()=>openWorkbook(book,options,entry);
  return entry;
}

function openWorkbook(book,{rpc,teacher=false,classes=[],students=[]},entry){
  const dialog=document.createElement('dialog');
  const themed=book.id==='mg3-u6';
  const advice=book.id==='mg1-u6';
  const firstYear=book.course==='Mega Goal 1';
  const mg1=book.id==='mg1-u5';
  const imageNames=advice?adviceImages:mg1?mg1Images:themed?unit6Images:defaultImages;
  const lessons=[...(book.lessons||[]),...(mg1?referenceCards:[])].sort((a,b)=>a.position-b.position);
  dialog.className='workbook-dialog'+(themed?' workbook-unit6':firstYear?' workbook-first-year':'');dialog.setAttribute('aria-label',workbookTitle);
  dialog.innerHTML='<header class="workbook-heading"><span>'+(advice?'🌿 ':mg1?'🩹 ':'🛒 ')+escape(book.course)+' • Unit '+escape(book.unit)+'</span><h2 lang="en">'+escape(book.title)+'</h2>'+
    '<p>'+workbookTitle+'</p>'+button('إغلاق الملزمة','close')+(themed?'<img class="workbook-cover" src="'+coverPath+'" alt="">':firstYear?'<img class="workbook-first-cover" src="'+imagePath(advice?'advice-cover':'mg1-u5-cover')+'" alt="">':'')+'</header><div class="workbook-content"><p role="status" data-message></p><div data-view></div></div>';
  entry.after(dialog);
  let audio;
  dialog.addEventListener('close',()=>{if(audio)void audio.close().catch(()=>{});dialog.remove();if(entry.isConnected)entry.focus()},{once:true});
  dialog.querySelector('[data-workbook=close]').onclick=()=>dialog.close();
  dialog.showModal();
  const view=dialog.querySelector('[data-view]'), message=dialog.querySelector('[data-message]');
  const show=(body)=>{message.textContent='';view.innerHTML=body;dialog.scrollTop=0};
  const query=(action)=>view.querySelector('[data-workbook="'+action+'"]');
  const on=(action,fn)=>{const b=query(action);if(b)b.onclick=async()=>{b.disabled=true;try{await fn()}catch(err){message.textContent=err.message}finally{b.disabled=false}}};
  const call=(op,data={})=>rpc(op,{book:book.id,...data});
  const previewHistory=new Map();
  const back=button('العودة إلى دروس الملزمة','home');
  let muted=false;

  function home(){
    show('<div class="nav">'+lessons.map((l,i)=>`<button type="button" class="workbook-tile" data-lesson="${i}"><span>${escape(l.icon)}</span><b lang="en">${escape(l.title)}</b>${!l.id?'<small>مرجع فقط</small>':teacher?'<small>'+(l.published?'منشور':'مغلق')+'</small>':l.completed?'<small>✅ مكتمل</small>':''}</button>`).join('')+'</div>'+
      button('تقرير الإنجاز','report')+button(muted?'تشغيل صوت الإجابة':'كتم صوت الإجابة','sound'));
    on('sound',()=>{muted=!muted;home()});
    on('report',async()=>{const data=(await call('report')).filter(row=>!row.book||row.book===book.id);show(back+'<h3>تقرير الإنجاز</h3><div data-results></div>');view.querySelector('[data-results]').append(workbookReport(data,{teacher,groups:teacher?classes:[]}));on('home',home)});
    for(const b of view.querySelectorAll('[data-lesson]'))b.onclick=async()=>{
      b.disabled=true;
      try{
        const lesson=lessons[Number(b.dataset.lesson)];
        if(!lesson.id){
          show(back+'<h3 lang="en">'+escape(lesson.title)+'</h3><p>لا تتضمن الصفحات المرفقة تدريبًا موضوعيًا لهذا الدرس.</p>');
          on('home',home);return;
        }
        if(teacher)edit(await call('edit',{id:lesson.id}),lesson);
        else play(lesson,await call('start',{id:lesson.id}));
      }catch(err){message.textContent=err.message}finally{b.disabled=false}
    };
  }

  function wordCards(l){
    const groups=l.position===1?book.vocabulary:l.position===5?book.vocabulary.filter(g=>g.group.startsWith('Reading')):[];
    if(!groups.length)return '';
    return '<details class="secure-card"'+(l.position===1?' open':'')+'><summary>🃏 بطاقات المفردات</summary>'+
      groups.map(g=>`<h4 lang="en">${escape(g.group)}</h4><div class="workbook-cards">${g.words.map(w=>`<article><button type="button" class="workbook-button" data-say="${escape(w.word)}" aria-label="نطق ${escape(w.word)}">🔊</button><b lang="en" dir="ltr">${escape(w.word)}</b><p lang="en" dir="ltr">${escape(w.en)}</p><p>${escape(w.ar)}</p></article>`).join('')}</div>`).join('')+'</details>';
  }

  function play(lesson,state,preview=null){
    const canDrag=(themed||firstYear)&&['image','match'].includes(state.question?.type);
    const errors=state.step-state.score;
    show(back+`<h3 lang="en">${escape(lesson.title)}</h3><div class="workbook-progress"><span aria-label="القلوب"> ${'💗'.repeat(Math.max(0,3-errors))}${'🤍'.repeat(Math.min(3,errors))}</span><label>التقدم ${state.step} / ${state.total} <progress max="${state.total}" value="${state.step}"></progress></label></div>`+
      wordCards(lesson)+(advice&&(lesson.position===5||state.question?.context==='healthy-reading')?
       '<details class="secure-card"><summary>Breaking the Habit — Getting Healthy</summary><p lang="en" dir="ltr">'+escape(adviceReading)+'</p><a href="'+adviceReadingUrl+'" target="_blank" rel="noopener noreferrer">النص الكامل في الكتاب المدرسي</a></details>':'')+(mg1&&lesson.position===5?'<details class="secure-card"><summary>Unusual Accidents and Deaths</summary><p lang="en" dir="ltr">'+escape(readingContext)+'</p><a href="'+readingUrl+'" target="_blank" rel="noopener noreferrer">النص الكامل في الكتاب المدرسي</a></details>':'')+(preview?'<p>معاينة المعلمة دون حفظ محاولة</p>':'')+
      (state.completed?`<div class="secure-card workbook-celebrate"><h3>${firstYear?'🎉 Great work! You finished the lesson!':'أحسنتِ! أكملتِ التدريب 🌟'}</h3><p>النتيجة ${state.score} من ${state.total}</p>${button('إعادة المحاولة','retry')}</div>`:
      `<section class="secure-card" data-question><p>${state.question.type==='image'?'مطابقة الصورة':state.question.type==='match'?'مطابقة المعنى':state.question.type==='correction'?'اختيار التصحيح المناسب':state.question.type==='gap'?'إكمال الفراغ':state.question.type==='truefalse'?'صح أو خطأ':'اختيار من متعدد'}</p>
      ${mg1&&state.question.context==='quick-check'?'<details class="secure-card"><summary>Common Accidents — Quick Check context</summary><p lang="en" dir="ltr">'+escape(listeningContext)+'</p></details>':''}<h4 lang="en" dir="ltr">${escape(state.question.prompt)}</h4>${state.question.type==='image'&&imageNames.includes(state.question.image)?`<img class="workbook-picture" src="${imagePath(state.question.image)}" alt="صورة المطابقة، سؤال ${state.step+1}">`:''}
      ${canDrag?'<p>اسحبي اختياركِ إلى الخانة أو اضغطي عليه مباشرة.</p><div class="workbook-drop" data-drop>أفلتي الإجابة هنا</div>':''}<div class="workbook-choices" lang="en" dir="ltr">${state.question.choices.map((c,i)=>`<button type="button" class="workbook-button" data-choice="${i}">${escape(c)}</button>`).join('')}</div><p data-feedback role="status"></p><div data-next></div></section>`));
    if(firstYear&&state.step>0&&(!preview||previewHistory.size)){
      view.insertAdjacentHTML('beforeend',button('السابق','previous'));
      on('previous',()=>review(lesson,state,state.step-1,preview));
    }
    on('home',home);
    on('retry',async()=>play(lesson,preview?previewState(preview):await call('start',{id:lesson.id,retry:true}),preview));
    for(const b of view.querySelectorAll('[data-say]'))b.onclick=()=>{
      if(!window.speechSynthesis||!window.SpeechSynthesisUtterance){message.textContent='النطق غير متاح في هذا المتصفح.';return}
      const speech=new SpeechSynthesisUtterance(b.dataset.say);speech.lang='en-US';speech.rate=.85;
      window.speechSynthesis.cancel();window.speechSynthesis.speak(speech);
    };
    const choices=[...view.querySelectorAll('[data-choice]')];
    const drop=view.querySelector('[data-drop]');
    if(drop){
      for(const choice of choices){
        choice.draggable=true;
        choice.ondragstart=e=>{if(!choice.disabled)e.dataTransfer.setData('application/x-workbook-choice',choice.dataset.choice)};
      }
      drop.ondragover=e=>{
        if(e.dataTransfer.types.includes('application/x-workbook-choice'))e.preventDefault();
      };
      drop.ondrop=e=>{
        e.preventDefault();
        const value=e.dataTransfer.getData('application/x-workbook-choice');
        const choice=value!==''?choices[Number(value)]:null;
        if(choice&&!choice.disabled)choice.click();
      };
    }
    for(const b of choices)b.onclick=async()=>{
      choices.forEach(c=>c.disabled=true);
      if(!muted){
        try{
          const Audio=window.AudioContext||window.webkitAudioContext;
          if(Audio){audio??=new Audio();void audio.resume().catch(()=>{})}
        }catch{/* Audio support varies by device. */}
      }
      try{
        const chosen=state.question.choices[Number(b.dataset.choice)];
        const correct=chosen===state.question.correct;
        const next=preview?{...previewState(preview,state.step+1,state.score+(correct?1:0)),correct,expected:state.question.correct}:
          await call('answer',{id:lesson.id,attempt:state.id,step:state.step,choice:chosen});
        if(preview)previewHistory.set(state.step,chosen);
        if(next.completed&&!preview)lesson.completed=true;
        if(!b.isConnected)return;
        if(next.correct&&!muted)chime(audio);
        const feedback=view.querySelector('[data-feedback]');
        feedback.textContent=next.correct?(firstYear?'✅ Well done!':'✅ إجابة صحيحة!'):'الإجابة المناسبة: '+next.expected;
        view.querySelector('[data-next]').innerHTML=button(next.completed?'عرض النتيجة':'السؤال التالي','next');
        on('next',()=>play(lesson,next,preview));
        query('next').focus();
      }catch(err){if(b.isConnected){message.textContent=err.message;choices.forEach(c=>c.disabled=false)}}
    };
  }

  async function review(lesson,state,step,preview){
    const record=preview?{question:preview[step],selected:previewHistory.get(step),expected:preview[step].correct}:
      await call('review',{id:lesson.id,attempt:state.id,step});
    const q=record.question;
    const visual=q.type==='image'&&imageNames.includes(q.image)?'<img class="workbook-picture" src="'+imagePath(q.image)+'" alt="صورة المطابقة">':'';
    show(back+'<div class="secure-card"><h3>مراجعة السؤال '+(step+1)+'</h3><p lang="en" dir="ltr">'+escape(q.prompt)+'</p>'+visual+
      '<p>اختياركِ: '+escape(record.selected)+'</p><p>الإجابة الصحيحة: '+escape(record.expected)+'</p></div>'+
      (step>0?button('السابق','previous'):'')+button('التالي','next'));
    on('home',home);
    on('previous',()=>review(lesson,state,step-1,preview));
    on('next',()=>step+1===state.step?play(lesson,state,preview):review(lesson,state,step+1,preview));
  }

  function previewState(questions,step=0,score=0){
    return {question:questions[step],step,score,total:questions.length,completed:step===questions.length};
  }

  function edit(data,lesson){
    const eligibleClasses=classes.filter(c=>c.course===book.course);
    const pick=(label,name,items,selected,nameOf)=>`<label>${label}<select multiple name="${name}" size="4">${items.map(v=>`<option value="${escape(v.id)}" ${selected.includes(v.id)?'selected':''}>${escape(nameOf(v))}</option>`).join('')}</select></label>`;
    show(back+`<h3 lang="en">${escape(lesson.title)}</h3><form>
      <label><input type="checkbox" name="published" ${data.published?'checked':''}> إتاحة الدرس للطالبات المستهدفات</label>
      <div class="secure-grid">${pick('الفصول','classes',eligibleClasses,data.classes,c=>c.name)}${pick('طالبات محددات','students',students.filter(s=>eligibleClasses.some(c=>c.id===s.class_id)),data.students,s=>s.full_name+' — '+eligibleClasses.find(c=>c.id===s.class_id).name)}</div>
      <div data-editor></div>${button('إضافة سؤال','add')}${button('معاينة التدريب','preview')} <button class="action">حفظ الدرس</button></form>`);
    on('home',home);
    const form=view.querySelector('form'), target=view.querySelector('[data-editor]');
    function add(q={type:'choice',prompt:'',choices:['',''],correct:''}){
      const box=document.createElement('fieldset');box.className='secure-card';if(q.context)box.dataset.context=q.context;
      box.innerHTML='<legend>سؤال</legend><label>النوع <select name="type">'+Object.entries({choice:'اختيار من متعدد',match:'مطابقة معنى',image:'مطابقة صورة',correction:'تصحيح خطأ',truefalse:'صح أو خطأ',gap:'إكمال الفراغ'}).map(([v,n])=>`<option value="${v}">${n}</option>`).join('')+'</select></label>'+
        '<label data-image>صورة المطابقة <select name="image">'+imageNames.map(n=>`<option>${n}</option>`).join('')+'</select></label>'+
        '<label>نص السؤال <textarea name="prompt" rows="2" maxlength="600" required></textarea></label><label>الخيارات، خيار في كل سطر <textarea name="choices" rows="3" required></textarea></label>'+
        '<label>رقم الخيار الصحيح <input type="number" name="correct" min="1" max="15" required></label>'+button('إزالة السؤال','remove');
      const field=name=>box.querySelector('[name="'+name+'"]');
      field('type').value=q.type;field('image').value=q.image||imageNames[0];field('prompt').value=q.prompt;
      field('choices').value=q.choices.join('\n');field('correct').value=q.choices.indexOf(q.correct)+1||1;
      const update=()=>{box.querySelector('[data-image]').hidden=field('type').value!=='image'};field('type').onchange=update;update();
      box.querySelector('button').onclick=()=>{if(target.children.length>1)box.remove()};target.append(box);
    }
    const extract=()=>{
      if(!form.reportValidity())throw Error('أكملي حقول الأسئلة.');
      return [...target.children].map(box=>{
        const value=name=>box.querySelector('[name="'+name+'"]').value;
        const choices=value('choices').split(/\r?\n/).map(x=>x.trim()).filter(Boolean),correct=choices[+value('correct')-1];
        if(!correct||choices.length<2||choices.length>15||new Set(choices).size!==choices.length)throw Error('راجعي الخيارات ورقم الإجابة الصحيحة.');
        const type=value('type');
        return {type,prompt:value('prompt').trim(),choices,correct,...(box.dataset.context?{context:box.dataset.context}:{}),...(type==='image'?{image:value('image')}:{})};
      })
    };
    data.questions.forEach(add);
    on('add',()=>{if(target.children.length<100)add()});
    on('preview',()=>{const q=extract();previewHistory.clear();play(lesson,previewState(q),q)});
    form.onsubmit=async event=>{
      event.preventDefault();const b=event.submitter;b.disabled=true;
      try{
        const selected=key=>[...form.elements[key].selectedOptions].map(o=>o.value);
        const published=form.elements.published.checked;
        await call('save',{id:lesson.id,revision:data.revision,questions:extract(),published,classes:selected('classes'),students:selected('students')});
        lesson.published=published;home();message.textContent='حُفظ الدرس وإعدادات الإتاحة.';
      }catch(err){message.textContent=err.message}finally{b.disabled=false}
    };
  }
  home();
  const initial=entry.dataset.journeyLesson;
  delete entry.dataset.journeyLesson;
  const selected=initial?lessons.findIndex(l=>l.id===initial):-1;
  if(selected>=0)view.querySelector('[data-lesson="'+selected+'"]').click();
}
