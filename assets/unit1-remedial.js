import {byStudentName,groupLabel,groupOptions,matchesStudent,tableMarkup} from './teacher-tables.js';
import {downloadWorkbook,printPrivateTable} from './spreadsheet.js';

const title='Remedial Plan – Unit 1';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const lessonNames=['التقويم القبلي | Pre-Assessment','تعلمي | Learn','تدربي | Practice','أتقني | Master'];
const planTitle=(extra='')=>`<div class="remedial-hero"><div><h3 lang="en" dir="ltr">${title}</h3>
  <p lang="en" dir="ltr">Mega Goal 1 – Big Changes</p><p>أول ثانوي · 10 درجات · الإتقان 80٪ · بدون مدة محددة</p>${extra}</div>
  <img src="assets/learning-companions.webp" alt="" width="144" height="112" loading="lazy"></div>`;
const action=(name,key)=>`<button type="button" class="action" data-remedial-action="${key}">${name}</button>`;
const percent=value=>value==null?'—':(value*20)+'٪';
const grade=value=>value==null?'—':value+' / 10';
const delta=row=>row.pre==null||row.first_post==null?null:(row.first_post-row.pre)*10;
const impact=row=>delta(row)==null?'—':new Intl.NumberFormat('ar-SA',{signDisplay:'exceptZero'}).format(delta(row))+' نقطة مئوية';
const weak=row=>row.best==null?'—':[...(row.vocabulary<4?['المفردات']:[]),...(row.grammar<4?['القواعد']:[])].join('، ')||'—';
const status=row=>row.best>=8?'متقنة':row.best!=null?'تحتاج إلى تدريب':row.started?'قيد الحل':'لم تبدأ';
const statsHeaders=['الطالبة','الفصل','الحالة','القبلي','أول بعدي','أفضل درجة','الأثر','محاولات البعدي','المفردات','القواعد','تحتاج إلى تدريب'];
const statsRow=row=>[row.name,groupLabel(row.class_name),status(row),grade(row.pre),grade(row.first_post),grade(row.best),
  delta(row)??'—',row.attempts,percent(row.vocabulary),percent(row.grammar),weak(row)];

function summaryBars(rows){
  const paired=rows.filter(r=>r.pre!=null&&r.first_post!=null);
  if(!paired.length)return '<p>تظهر المقارنة بعد اكتمال التقويمين القبلي والبعدي.</p>';
  const mean=key=>Math.round(10*paired.reduce((n,r)=>n+r[key],0)/paired.length);
  return `<figure class="remedial-impact"><figcaption>متوسط التقويمين للمشاركات المكتملات (${paired.length})</figcaption>
    ${[['القبلي',mean('pre')],['أول بعدي',mean('first_post')]].map(([label,value])=>
    `<div><span>${label}</span><meter aria-label="${label}" min="0" max="100" value="${value}"></meter><b>${value}٪</b></div>`).join('')}</figure>`;
}

export function renderRemedialReport(root,rows,classes=[],{allowExport=false}={}){
  if(!root)return;
  root.innerHTML=`<h4>تقرير خطة الوحدة الأولى وقياس الأثر</h4><div class="table-filters">
    <label>الشعبة <select data-report-class>${groupOptions(classes)}</select></label>
    <label>بحث باسم الطالبة <input type="search" data-report-name></label></div>
    ${allowExport?action('تصدير Excel','xlsx')+' '+action('طباعة تقرير الأثر','print'):''}
    <div data-report-totals></div><div data-report-rows></div><div data-report-person></div>`;
  const group=root.querySelector('[data-report-class]');
  const search=root.querySelector('[data-report-name]');
  let dataRows,reportTitle;
  const draw=()=>{
    const scope=rows.filter(r=>(!group.value||r.class_id===group.value)&&matchesStudent(r.name,search.value))
      .sort((a,b)=>byStudentName(a.name,b.name));
    const mastered=scope.filter(r=>r.best>=8).length;
    const submitted=scope.filter(r=>r.first_post!=null).length;
    const ratio=scope.length?Math.round(100*mastered/scope.length)+'٪':'—';
    const summary=[['الطالبات',scope.length],['أكملن التقويم البعدي',submitted],['حققن الإتقان',mastered],['نسبة الإتقان من الطالبات المعروضات',ratio]];
    root.querySelector('[data-report-totals]').innerHTML='<div class="remedial-metrics">'+summary.map(([label,value])=>
      `<div><b>${value}</b><span>${label}</span></div>`).join('')+'</div>'+summaryBars(scope);
    const list=root.querySelector('[data-report-rows]');
    const person=root.querySelector('[data-report-person]');
    list.innerHTML=tableMarkup(statsHeaders,scope.map(statsRow));
    person.innerHTML=scope.length?`<label>تقرير فردي <select><option value="">اختاري طالبة</option>
      ${scope.map(r=>`<option value="${esc(r.id)}">${esc(r.name)} · ${esc(groupLabel(r.class_name))}</option>`).join('')}</select></label><div></div>`:'';
    if(scope.length)person.querySelector('select').onchange=e=>{
      const row=scope.find(x=>x.id===e.target.value);
      person.lastElementChild.innerHTML=row?ownSummary(row)+tableMarkup(['المحاولة','الدرجة'],row.history
        .map(item=>[item.attempt,grade(item.score)]))+(allowExport?action('طباعة التقرير الفردي','individual'):''):'';
      const print=person.querySelector('[data-remedial-action=individual]');
      if(print)print.onclick=()=>printPrivateTable(title+' — '+row.name,[statsHeaders,statsRow(row),[],
        ['المحاولة','الدرجة'],...row.history.map(item=>[item.attempt,item.score])]);
    };
    reportTitle=title+' — '+(group.value?groupLabel(classes.find(c=>c.id===group.value)?.name):'جميع الشعب');
    const history=scope.flatMap(row=>row.history.map(item=>[row.name,groupLabel(row.class_name),item.attempt,item.score,item.submitted_at]));
    dataRows=[statsHeaders,...scope.map(statsRow),[],...summary,[],['الطالبة','الشعبة','المحاولة','الدرجة','تاريخ التسليم'],...history];
  };
  group.onchange=draw;
  search.oninput=draw;
  if(allowExport){
    root.querySelector('[data-remedial-action=xlsx]').onclick=()=>downloadWorkbook('Unit-1-Remedial-Report.xlsx',reportTitle,dataRows);
    root.querySelector('[data-remedial-action=print]').onclick=()=>printPrivateTable(reportTitle,dataRows);
  }
  draw();
}

function ownSummary(row){
  const items=[['القبلي',grade(row.pre)],['أول بعدي',grade(row.first_post)],['أفضل درجة',grade(row.best)],
    ['الأثر',impact(row)],['محاولات البعدي',row.attempts],['المفردات',percent(row.vocabulary)],['القواعد',percent(row.grammar)]];
  return '<div class="remedial-metrics">'+items.map(([label,value])=>`<div><b>${esc(value)}</b><span>${label}</span></div>`).join('')+
    '</div>'+summaryBars([row])+(row.best!=null?`<p>الحالة <b>${status(row)}</b> · تحتاج إلى تدريب <b>${weak(row)}</b></p>`:'');
}

export async function mountRemedialReadOnly(root,rpc,lead=false){
  if(!root)return;
  try{
    const data=await rpc(lead?'lead':'family');
    if(!root.isConnected||!data)return;
    if(lead){
      if(data.state==='draft'||!data.rows.length)return;
      root.className='unit1-remedial';
      const classes=[...new Map(data.rows.map(r=>[r.class_id,{id:r.class_id,name:r.class_name}])).values()];
      renderRemedialReport(root,data.rows,classes);
    }else{
      root.className='unit1-remedial';
      root.innerHTML=planTitle()+ownSummary(data);
    }
  }catch{if(root.isConnected)root.textContent='تعذّر تحميل تقرير خطة الوحدة الأولى.';}
}

function learnMarkup(content){
  return `<div class="remedial-learn">
    ${content.vocab.map(([word,en,ar,example,icon])=>`<details><summary><span class="remedial-visual" aria-hidden="true">${esc(icon)}</span> <b lang="en">${esc(word)}</b></summary>
      <p dir="ltr" lang="en">${esc(en)}</p><p>${esc(ar)}</p><p dir="ltr" lang="en"><em>${esc(example)}</em></p></details>`).join('')}
    ${content.grammar.map(([name,rule,example])=>`<article dir="ltr" lang="en"><h5>${esc(name)}</h5><p>${esc(rule)}</p><p><em>${esc(example)}</em></p></article>`).join('')}
    </div>`;
}
function editorMarkup(content){
  const input=(name,value,max=500)=>`<input aria-label="${name}" name="${name}" value="${esc(value)}" maxlength="${max}" required>`;
  const editLines=(items,labels,key)=>items.map((row,i)=>`<fieldset data-edit="${key}" dir="auto"><legend>${esc(row[0])}</legend>
      ${row.map((field,j)=>`<label>${labels[j]} ${input(key+i+'-'+j,field,j===4?24:500)}</label>`).join('')}</fieldset>`).join('');
  const editQuestions=(items,key)=>items.map((q,i)=>`<fieldset data-edit="${key}" dir="ltr" lang="en">
      <legend>${i+1}. ${q.skill==='vocabulary'?'Vocabulary':'Grammar'}</legend>
      <label>Question ${input('prompt',q.prompt)}</label>
      ${q.choices.map((choice,c)=>`<label>Option ${c+1} ${input('choice',choice,200)}</label>`).join('')}
      <label>Correct option <select name="key">${q.choices.map((_,c)=>`<option value="${c}" ${Number(q.key)===c?'selected':''}>${c+1}</option>`).join('')}</select></label>
      <label>Explanation ${input('why',q.why)}</label></fieldset>`).join('');
  return `<details><summary>تعديل بطاقات المفردات وشرح القواعد</summary>
    ${editLines(content.vocab,['الكلمة','المعنى بالإنجليزية','المعنى بالعربية','المثال','الرمز'],'vocab')}
    ${editLines(content.grammar,['القاعدة','الشرح','المثال'],'grammar')}</details>
    <details><summary>تعديل أسئلة التقويمين</summary>${editQuestions(content.questions,'questions')}</details>
    <details><summary>تعديل أسئلة التدريب</summary>${editQuestions(content.practice,'practice')}</details>`;
}
function readEditor(form,old){
  const fields=key=>[...form.querySelectorAll(`[data-edit="${key}"]`)];
  const readLines=key=>fields(key).map(field=>[...field.querySelectorAll('input')].map(input=>input.value.trim()));
  const readQuestions=key=>fields(key).map((field,i)=>({...old[key][i],
    prompt:field.querySelector('[name=prompt]').value.trim(),choices:[...field.querySelectorAll('[name=choice]')].map(x=>x.value.trim()),
    key:Number(field.querySelector('[name=key]').value),why:field.querySelector('[name=why]').value.trim()}));
  return {vocab:readLines('vocab'),grammar:readLines('grammar'),questions:readQuestions('questions'),practice:readQuestions('practice')};
}

export async function mountTeacherRemedial(root,rpc,classes,students){
  root.className='unit1-remedial';
  root.textContent='جارٍ تحميل خطة الوحدة الأولى…';
  try{
    const data=await rpc('teacher');
    if(!root.isConnected)return;
    const eligible=new Set(classes.map(c=>c.id));
    const pupils=students.filter(s=>s.active&&eligible.has(s.class_id)).sort((a,b)=>byStudentName(a.full_name,b.full_name));
    root.innerHTML=planTitle()+`<p><b>الحالة</b> · ${{draft:'مسودة',published:'منشورة',closed:'مغلقة'}[data.state]}</p>
      <details><summary>معاينة الخطة</summary>${learnMarkup(data.content)}
      <details><summary>التقويم القبلي والبعدي</summary>${previewItems(data.content.questions)}</details>
      <details><summary>التدريب</summary>${previewItems(data.content.practice)}</details></details>
      <form data-remedial-editor>
        <details><summary>الفصول والطالبات المستهدفات</summary>
        <p>لعرض الخطة لطالبات محددات فقط، أزيلي تحديد الشعب ثم حددي الطالبات.</p>
        <div class="remedial-targets">${classes.map(c=>`<label><input type="checkbox" name="classes" value="${esc(c.id)}" ${data.classes.includes(c.id)?'checked':''}> ${esc(groupLabel(c.name))}</label>`).join('')}</div>
        <label>طالبات محددات <select name="pupils" multiple size="5">${pupils.map(s=>`<option value="${esc(s.id)}" ${data.pupils.includes(s.id)?'selected':''}>${esc(s.full_name)} · ${esc(groupLabel(classes.find(c=>c.id===s.class_id)?.name))}</option>`).join('')}</select></label></details>
        ${editorMarkup(data.content)}
        <button class="action" type="submit" value="${data.state}">حفظ ${data.state==='draft'?'المسودة':'الإعدادات'}</button>
        <button class="action secondary" type="submit" value="${data.state==='published'?'closed':'published'}">${data.state==='published'?'إغلاق الخطة':'نشر الخطة'}</button>
        <p role="status"></p></form><div data-remedial-report></div>`;
    renderRemedialReport(root.querySelector('[data-remedial-report]'),data.rows,classes,{allowExport:true});
    const form=root.querySelector('form');
    form.onsubmit=async e=>{
      e.preventDefault();
      const next=e.submitter.value;
      if(next!==data.state&&!window.confirm(next==='published'?'إتاحة الخطة للطالبات المستهدفات؟':'إغلاق الخطة أمام المحاولات الجديدة؟'))return;
      const controls=[...form.querySelectorAll('button[type=submit]')];
      controls.forEach(b=>b.disabled=true);
      try{
        const values=new FormData(form);
        await rpc('settings',{state:next,revision:data.revision,content:readEditor(form,data.content),classes:values.getAll('classes'),pupils:values.getAll('pupils')});
        if(root.isConnected)await mountTeacherRemedial(root,rpc,classes,students);
      }catch(error){form.querySelector('[role=status]').textContent=error.message||'تعذّر الحفظ.';}
      finally{controls.forEach(b=>b.disabled=false);}
    };
  }catch{if(root.isConnected)root.textContent='تعذّر تحميل الخطة. أعيدي فتح القسم.';}
}
function previewItems(items){
  return '<ol dir="ltr" lang="en">'+items.map(q=>`<li>${esc(q.prompt)}<ul>${q.choices.map((c,i)=>`<li>${i===Number(q.key)?'<b>'+esc(c)+'</b>':esc(c)}</li>`).join('')}</ul><p>${esc(q.why)}</p></li>`).join('')+'</ol>';
}

// Stable order per attempt across reloads. Keep stored answers indexed by original choice.
function orderItems(list,draft){
  const rank=value=>{
    let hash=2166136261;
    for(const c of draft.id+'-'+value)hash=Math.imul(hash^c.charCodeAt(0),16777619);
    return hash>>>0;
  };
  const reorder=(items,key)=>{
    const sorted=[...items].sort((a,b)=>rank(key(a))-rank(key(b)));
    if(sorted.every((x,i)=>x===items[i]))sorted.push(sorted.shift());
    return sorted;
  };
  const items=draft.phase==='post'?reorder(list,q=>q.id):list;
  return items.map(q=>({...q,display:draft.phase==='post'?reorder([0,1,2,3],i=>q.id+'-'+i):[0,1,2,3]}));
}

function soundChime(audio){
  if(!audio||audio.state!=='running')return;
  const note=audio.createOscillator(),gain=audio.createGain();
  note.frequency.value=659;
  gain.gain.setValueAtTime(.045,audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.24);
  note.connect(gain).connect(audio.destination);
  note.onended=()=>{note.disconnect();gain.disconnect();};
  note.start(); note.stop(audio.currentTime+.25);
}
function questionMarkup(q,chosen){
  return `<fieldset data-question="${esc(q.id)}" dir="ltr" lang="en"><legend>${esc(q.prompt)}</legend>
    ${(q.display||[0,1,2,3]).map(i=>`<label class="quiz-option"><input type="radio" name="${esc(q.id)}" value="${i}" ${Number(chosen)===i&&chosen!=null?'checked':''} required> ${esc(q.choices[i])}</label>`).join('')}
    <p role="status"></p></fieldset>`;
}

export function mountStudentRemedial(root,rpc,studentName=''){
  if(!root)return;
  let sound=false,audio,sequence=0;
  root.hidden=true;
  root.className='unit1-remedial';
  async function load(showPractice=false){
    const call=++sequence;
    try{
      const state=await rpc('view');
      if(!root.isConnected||call!==sequence||!state)return;
      root.hidden=false;
      render(state,showPractice);
    }catch{if(!root.hidden&&root.isConnected)root.querySelector('[data-remedial-status]').textContent='تعذّر تحديث الخطة. أعيدي فتح القسم.';}
  }
  function render(state,showPractice){
    const {stage,closed,metrics,draft}=state;
    const mastery=metrics.best>=8;
    root.innerHTML=planTitle()+`<p data-remedial-status role="status"></p>
      ${closed?'<p>الخطة مغلقة.</p>':`<ol class="remedial-stages">${lessonNames.map((s,i)=>`<li ${i===stage?'aria-current="step"':''}>${i<stage?'✓ ':''}${s}</li>`).join('')}</ol>
      <progress aria-label="تقدم الخطة" max="4" value="${metrics.first_post!=null?4:stage}"></progress>`}
      ${mastery?`<article class="remedial-champion"><h4 lang="en">🏆 Unit 1 Mastery Champion</h4><p lang="en">Excellent Work! I’m Proud of You!</p>
      ${action('طباعة شهادة الإتقان','certificate')}</article>`:''}
      <div data-remedial-current></div>`;
    const body=root.querySelector('[data-remedial-current]');
    const message=root.querySelector('[data-remedial-status]');
    const certificate=root.querySelector('[data-remedial-action=certificate]');
    if(certificate)certificate.onclick=()=>printPrivateTable('🏆 Unit 1 Mastery Champion',
      [['الطالبة','المقرر','درجة الإتقان'],[studentName,'Mega Goal 1 – Big Changes',grade(metrics.best)]]);
    if(closed){body.innerHTML=ownSummary(metrics);return;}
    if(draft){assessment(draft,body,message);return;}
    if(stage===0)body.innerHTML='<p>ابدئي بقياس مستواكِ في المفردات والقواعد.</p>'+action('ابدئي التقويم القبلي','start');
    if(stage===1){
      body.innerHTML=`<p>حُفظت الدرجة القبلية ${grade(metrics.pre)}.</p><h4>تعلمي | Learn</h4>${learnMarkup(state.learn)}`+action('انتقلي إلى التدريب','advance');
    }
    if(stage===2||showPractice){practice(state,body,message,showPractice);return;}
    if(stage===3){
      body.innerHTML=(metrics.first_post!=null?ownSummary(metrics):'<p lang="en">You Can Do It!</p>')+
        (state.review?`<details><summary>التغذية الراجعة لآخر تقويم بعدي</summary><ol lang="en" dir="ltr">${state.review.questions.map(q=>
          `<li>${esc(q.prompt)}<p>${Number(state.review.answers[q.id])===Number(q.key)?'✓':'✦'} ${esc(q.choices[q.key])} · ${esc(q.why)}</p></li>`).join('')}</ol></details>`:'')+
        action(metrics.first_post==null?'ابدئي التقويم البعدي':'أعيدي التقويم البعدي','start')+' '+action('عودي إلى التدريب','practice');
      body.querySelector('[data-remedial-action=practice]').onclick=()=>render(state,true);
    }
    const next=body.querySelector('[data-remedial-action=start],[data-remedial-action=advance]');
    if(next)next.onclick=async()=>{
      next.disabled=true;
      try{
        if(next.dataset.remedialAction==='advance'){await rpc('advance');await load();}
        else assessment(await rpc('start',{phase:stage===0?'pre':'post'}),body,message);
      }catch(error){message.textContent=error.message||'تعذّر إكمال العملية.';}
      finally{next.disabled=false;}
    };
  }
  function assessment(draft,body,message){
    const items=orderItems(draft.questions,draft);
    body.innerHTML=`<h4>${lessonNames[draft.phase==='pre'?0:3]}</h4>
      <p>تُحفظ إجاباتكِ أثناء الحل، ويمكنكِ العودة إليها لاحقًا.</p>
      <form><progress aria-label="الإجابات" max="10" value="${Object.keys(draft.answers).length}"></progress>
      ${items.map(q=>questionMarkup(q,draft.answers[q.id])).join('')}
      <button class="action" type="submit">تسليم التقويم</button></form>`;
    const form=body.querySelector('form');
    const scoreProgress=form.querySelector('progress');
    let saving=Promise.resolve(),revision=draft.revision,sending=false;
    const selected=()=>Object.fromEntries(new FormData(form));
    const args=answers=>({phase:draft.phase,id:draft.id,revision,answers});
    form.onchange=()=>{
      if(sending)return;
      const answers=selected();
      scoreProgress.value=Object.keys(answers).length;
      saving=saving.then(async()=>{
        revision=await rpc('save',args(answers));
        message.textContent='حُفظت إجاباتكِ تلقائيًا.';
      }).catch(error=>{message.textContent=error.message||'تعذّر الحفظ التلقائي.';});
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(sending)return;
      sending=true;
      const answers=selected();
      [...form.elements].forEach(el=>el.disabled=true);
      try{
        await saving;
        await rpc('submit',args(answers));
        await load();
        root.querySelector('[data-remedial-status]').textContent='تم حفظ الدرجة.';
      }catch(error){message.textContent=error.message||'تعذّر تسليم التقويم.';}
      finally{sending=false;[...form.elements].forEach(el=>el.disabled=false);}
    };
  }
  function practice(state,body,message,returning){
    body.innerHTML=`<h4>تدربي | Practice</h4><p lang="en">Keep Going! Believe in Yourself!</p>
      <label><input type="checkbox" data-sound ${sound?'checked':''}> مؤثر صوتي اختياري</label>
      <progress aria-label="تقدم التدريب" max="10" value="${Object.keys(state.practice_answers).length}"></progress>
      <div>${state.practice.map(q=>questionMarkup(q,state.practice_answers[q.id])).join('')}</div>
      ${action(returning?'العودة للتقويم البعدي':'انتقلي إلى التقويم البعدي','practice-done')}`;
    const completed=new Set(Object.keys(state.practice_answers));
    const next=body.querySelector('[data-remedial-action=practice-done]');
    next.disabled=!returning&&completed.size<10;
    body.querySelector('[data-sound]').onchange=e=>{
      sound=e.target.checked;
      const Context=window.AudioContext||window.webkitAudioContext;
      if(sound&&Context){
        try{audio??=new Context();void audio.resume().catch(()=>{});}catch{}
      }
    };
    for(const field of body.querySelectorAll('[data-question]')){
      field.onchange=async e=>{
        const choice=Number(e.target.value);
        field.disabled=true;
        const note=field.querySelector('[role=status]');
        try{
          const res=await rpc('practice',{question:field.dataset.question,choice});
          const q=state.practice.find(x=>x.id===field.dataset.question);
          note.textContent=(res.correct?'✓ Excellent Work! ':'Try again! Correct answer: '+q.choices[res.key]+'. ')+res.why;
          if(res.correct&&sound){try{soundChime(audio);}catch{}}
          completed.add(q.id);
          body.querySelector('progress').value=completed.size;
          next.disabled=!returning&&completed.size<10;
        }catch(error){note.textContent=error.message||'تعذّر حفظ الإجابة.';}
        finally{field.disabled=false;}
      };
    }
    next.onclick=async()=>{
      next.disabled=true;
      try{if(!returning)await rpc('advance');await load();}
      catch(error){message.textContent=error.message||'تعذّر الانتقال.';next.disabled=false;}
    };
  }
  void load();
}
