import {downloadWorkbook, printPrivateTable} from './spreadsheet.js';
import {byStudentName,groupLabel,groupOptions,matchesStudent,tableMarkup as table} from './teacher-tables.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[char]);
const action=(label,id)=>`<button type="button" class="action secondary" data-exam="${id}">${label}</button>`;
const date=value=>value?new Intl.DateTimeFormat('ar-SA',{
  dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Riyadh'
}).format(new Date(value)):'—';
const localTime=value=>value?new Date(new Date(value).getTime()+3*3600000).toISOString().slice(0,16):'';
const asRiyadh=value=>value?new Date(value+':00+03:00').toISOString():null;
const stateLabel={not_started:'لم تبدأ',started:'قيد الحل',submitted:'تم التسليم'};
const examOpen=exam=>exam.published&&!exam.released&&!exam.manually_closed&&
  Date.now()>=Date.parse(exam.opens_at)&&(!exam.closes_at||Date.now()<Date.parse(exam.closes_at));
const status=exam=>!exam.published?'مسودة':exam.released?'مغلق · النموذج متاح':
  examOpen(exam)?'مفتوح':!exam.manually_closed&&Date.now()<Date.parse(exam.opens_at)?'مجدول':'مغلق';
const durationText=value=>value==null?'بدون مدة محددة':esc(value)+' دقيقة';
const durationFields=(value,locked=false)=>`<label>طريقة التوقيت <select name="timing" ${locked&&value==null?'disabled':''}>
  <option value="untimed" ${value==null?'selected':''}>بدون مدة محددة</option>
  <option value="timed" ${value!=null?'selected':''}>مدة محددة</option></select></label>
  <label data-exam-duration>المدة بالدقائق <input name="duration" type="number" min="1" max="180" value="${value??20}"></label>`;
function setupTiming(form){
  const {timing,duration}=form.elements;
  function update(){
    const timed=timing.value==='timed';
    form.querySelector('[data-exam-duration]').hidden=!timed;
    duration.required=timed;
    duration.disabled=!timed;
  }
  timing.onchange=update;
  update();
  return ()=>timing.value==='timed'?Number(duration.value):null;
}
function questionList(questions,answers={},review=false){
  return questions.map((q,i)=>`<fieldset lang="en" dir="ltr">
    <legend>${i+1}. ${esc(q.prompt)} <small>(${esc(q.points)} pt)</small></legend>
    ${q.choices.map(choice=>`<label class="quiz-option"><input type="radio"
      name="${esc(q.id)}" value="${esc(choice)}" ${answers[q.id]===choice?'checked':''}
      ${review?'disabled':''}> ${esc(choice)}</label>`).join('')}
    ${review?`<p>Correct answer: ${esc(q.correct)}</p>`:''}
  </fieldset>`).join('');
}

export function mountOfficialExams(root,rpc,{teacher=false,classes=[]}={}){
  let generation=0;
  let timer;
  let exam;
  const clearTimer=()=>clearInterval(timer);
  const render=(contents)=>{
    clearTimer();
    root.innerHTML=`<h3>الاختبارات الرسمية</h3><p role="status" data-exam-status></p><div data-exam-view>${contents}</div>`;
  };
  const message=text=>{
    const box=root.querySelector('[data-exam-status]');
    if(box)box.textContent=text;
  };
  const find=key=>root.querySelector(`[data-exam="${key}"]`);
  const current=serial=>root.isConnected&&generation===serial;
  const showList=async()=>{
    const serial=++generation;
    render('');
    message('جارٍ تحميل الاختبارات…');
    try{
      const exams=await rpc('list');
      if(!current(serial))return;
      if(!teacher&&!exams?.length){root.replaceChildren();return}
      render((teacher?action('إنشاء اختبار رسمي','new'):'')+(exams?.length?exams.map((item,index)=>`<div class="secure-card" data-journey-exam="${esc(item.id)}">
        <strong dir="ltr">${esc(item.title)}</strong>
        <p>${esc(item.course)} · ${durationText(item.duration_minutes)} · ${esc(item.max_score)} درجة · ${status(item)}</p>
        ${action(teacher?'إدارة الاختبار':'فتح الاختبار',index)}
      </div>`).join(''):'<p>لا توجد اختبارات رسمية.</p>'));
      if(teacher)find('new').onclick=()=>void create();
      exams?.forEach((item,index)=>find(index).onclick=()=>{
        exam=item;
        void (teacher?edit():openStudent());
      });
    }catch{if(current(serial))message('تعذّر تحميل الاختبارات الرسمية.')}
  };

  async function create(){
    const serial=++generation;
    render(action('العودة إلى الاختبارات','back'));
    find('back').onclick=showList;
    try{
      const classes=await rpc('create_options');
      if(!current(serial))return;
      render(`${action('العودة إلى الاختبارات','back')}
        <form data-exam-create><h4>إنشاء مسودة اختبار رسمي</h4>
          <label>عنوان الاختبار <input name="title" maxlength="180" required></label>
          <label>الوحدات <input name="units" maxlength="180"></label>
          <label>عدد الأسئلة <input name="question_count" type="number" min="1" max="30" value="15" required></label>
          ${durationFields(null)}
          <fieldset><legend>الفصول من مقرر واحد</legend>${classes.map(c=>
            `<label class="quiz-option"><input type="checkbox" name="classes" value="${esc(c.id)}"> ${esc(c.name)}</label>`).join('')}</fieldset>
          <button type="submit" class="action">إنشاء المسودة</button>
        </form>`);
      find('back').onclick=showList;
      const form=root.querySelector('[data-exam-create]');
      const getDuration=setupTiming(form);
      form.onsubmit=async e=>{
        e.preventDefault();
        const fields=new FormData(form),classes=fields.getAll('classes');
        if(!classes.length){message('اختاري فصلًا واحدًا على الأقل.');return}
        const submit=e.submitter;
        submit.disabled=true;
        try{
          const created=await rpc('create',null,{title:fields.get('title'),units:fields.get('units'),
            question_count:Number(fields.get('question_count')),duration_minutes:getDuration(),classes});
          if(current(serial)){exam=created;await edit();message('أُنشئت مسودة الاختبار.')}
        }catch(error){if(current(serial))message(error.message||'تعذّر إنشاء المسودة.')}
        finally{submit.disabled=false}
      };
    }catch(error){if(current(serial))message(error.message||'تعذّر تحميل الفصول.')}
  }

  async function edit(){
    const serial=++generation;
    render('');
    message('جارٍ تحميل إعدادات الاختبار…');
    try{
      const data=await rpc('teacher',exam.id);
      if(!current(serial))return;
      exam=data;
      const {report,questions}=data;
      const headers=['الطالبة','الفصل','الحالة','المحاولة','وقت البدء','وقت التسليم','الدرجة','المحاولات السابقة'];
      const groups=[...new Set([...classes.map(c=>c.name),...report.roster.map(p=>p.class_name)])]
        .filter(Boolean).map(name=>({id:name,name}));
      const row=p=>[p.full_name,p.class_name,stateLabel[p.status],p.attempt||'—',
        date(p.started_at),date(p.submitted_at),p.score??'—',
        p.history.map(h=>h.attempt+': '+(h.score??'—')).join(' · ')];
      const analysisHeaders=['السؤال','الإجابات الصحيحة','بلا إجابة','توزيع الخيارات'];
      const analysisRows=report.analysis.map(q=>[q.prompt,q.correct_count,q.blank,
        q.choices.map(c=>c.choice+': '+c.count).join(' · ')]);
      render(`${action('العودة إلى الاختبارات','back')} ${action('تحديث النتائج','reload')}
        <h4 dir="ltr">${esc(data.title)}</h4><p dir="ltr">${esc(data.units)}</p>
        <p>${status(data)} · ${esc(data.max_score)} درجة · ${esc(data.classes.join('، '))}</p>
        <details><summary>معاينة الاختبار</summary>
          <p lang="en" dir="ltr">Choose the correct answer.</p>${questionList(questions)}
        </details>
        <form data-exam-settings>
          <h4>المدة والمواعيد · توقيت السعودية</h4>
          ${durationFields(data.duration_minutes,data.locked)}
          <p>في الاختبار دون مدة محددة، يبقى التسليم يدويًا. موعد الإغلاق العام يوقف العمل ويحفظ المسودات.</p>
          <label>موعد الفتح <input name="opening" type="datetime-local" value="${localTime(data.opens_at)}" ${data.locked?'disabled':''}></label>
          <label>موعد الإغلاق <input name="closing" type="datetime-local" value="${localTime(data.closes_at)}"></label>
          ${data.locked?'<p>حُفظت الأسئلة والدرجات الأصلية للمحاولات التي بدأت.</p>':`<details><summary>تعديل الأسئلة والدرجات</summary>${
            questions.map((q,i)=>`<fieldset lang="en" dir="ltr" data-question>
              <legend>${i+1}. ${esc(q.part)} · Unit ${esc(q.unit)}</legend>
              <label>Question <input name="prompt" maxlength="500" value="${esc(q.prompt)}" required></label>
              ${q.choices.map((choice,j)=>`<label>Option ${j+1} <input name="choice" maxlength="200" value="${esc(choice)}" required></label>`).join('')}
              <label>Correct option <select name="correct">${q.choices.map((choice,j)=>`<option value="${j}" ${choice===q.correct?'selected':''}>${j+1}</option>`).join('')}</select></label>
              <label>Points <input name="points" type="number" min="1" max="99" value="${esc(q.points)}" required></label>
            </fieldset>`).join('')
          }</details>`}
          ${data.released?'':`<button class="action" type="submit" value="save">${data.published?'حفظ الإعدادات':'حفظ المسودة'}</button>
          ${data.published?'':'<button class="action secondary" type="submit" value="publish">نشر الاختبار</button>'}`}
        </form>
        ${data.published&&!data.released&&data.duration_minutes==null?
          action(examOpen(data)?'إغلاق الاختبار الآن':'فتح الاختبار الآن','toggle'):''}
        <h4>متابعة الطالبات</h4>
        <div class="table-filters"><label>الشعبة <select data-exam-group>${groupOptions(groups)}</select></label>
        <label>بحث باسم الطالبة <input type="search" data-exam-search></label></div>
        <div data-exam-stats aria-live="polite"></div>
        ${action('تصدير Excel','excel')} ${action('طباعة النتائج','print')}
        <div data-exam-roster></div>
        <details><summary>تحليل كل سؤال</summary><p>يشمل هذا التحليل جميع الشعب.</p>${table(analysisHeaders,analysisRows)}</details>
        ${data.published&&!data.released?`<form data-exam-reopen>
          <h4>إعادة فتح الاختبار لطالبة</h4>
          <label>الطالبة <select name="student" required><option value="">اختاري طالبة</option>${
            report.roster.filter(p=>p.status==='submitted'||(data.duration_minutes==null&&p.status==='started')).map(p=>`<option value="${esc(p.id)}">${esc(p.full_name)} · ${esc(p.class_name)}</option>`).join('')
          }</select></label>
          <label>حتى (توقيت السعودية) <input type="datetime-local" name="until" required></label>
          <button type="submit" class="action secondary">إعادة فتح المحاولة</button>
        </form>`:` `}
        ${data.published&&!data.released?action('إتاحة نموذج الإجابة بعد الإغلاق','release'):''}`);
      find('back').onclick=showList;
      find('reload').onclick=edit;
      const group=root.querySelector('[data-exam-group]');
      const search=root.querySelector('[data-exam-search]');
      let output,exportTitle;
      function drawRoster(){
        const scope=report.roster.filter(p=>!group.value||p.class_name===group.value);
        const rows=scope.filter(p=>matchesStudent(p.full_name,search.value))
          .sort((a,b)=>byStudentName(a.full_name,b.full_name)).map(row);
        const submitted=scope.filter(p=>p.status==='submitted').length;
        const scores=scope.flatMap(p=>{
          const value=[...p.history].reverse().find(h=>h.submitted_at&&h.score!=null)?.score??p.score;
          return value==null?[]:[Number(value)];
        });
        const avg=scores.length?(scores.reduce((sum,n)=>sum+n,0)/scores.length).toFixed(2):'—';
        const statsRows=[
          ['إجمالي الطالبات',scope.length],
          ['لم تبدأ',scope.filter(p=>p.status==='not_started').length],
          ['قيد الحل',scope.filter(p=>p.status==='started').length],
          ['تم التسليم',submitted],
          ['متوسط الدرجات',avg==='—'?avg:avg+' / '+data.max_score],
          ['نسبة الإنجاز',scope.length?Math.round(100*submitted/scope.length)+'٪':'—'],
          ['أعلى درجة',scores.length?Math.max(...scores):'—'],
          ['أقل درجة',scores.length?Math.min(...scores):'—'],
          ['النجاح (50٪ فأكثر)',scores.length?Math.round(100*scores.filter(n=>n*2>=data.max_score).length/scores.length)+'٪':'—']
        ];
        exportTitle=data.title+' — '+(group.value?groupLabel(group.value):'جميع الشعب');
        root.querySelector('[data-exam-stats]').innerHTML='<dl class="exam-class-stats">'+statsRows.map(([label,value])=>
          `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')+'</dl>';
        root.querySelector('[data-exam-roster]').innerHTML=table(headers,rows);
        output=[headers,...rows,[],...statsRows];
        if(!group.value&&!search.value.trim())output.push([],analysisHeaders,...analysisRows);
      }
      group.onchange=drawRoster;
      search.oninput=drawRoster;
      drawRoster();
      find('excel').onclick=()=>downloadWorkbook(group.value?'exam-results-'+groupLabel(group.value)+'.xlsx':'English-Test-Units-2-and-3.xlsx',exportTitle,output);
      find('print').onclick=()=>printPrivateTable(exportTitle,output);
      async function run(control,operation,values,confirmation){
        if(confirmation&&!window.confirm(confirmation))return;
        control.disabled=true;
        try{
          await rpc(operation,data.id,values);
          if(current(serial)){await edit();message('تم الحفظ.')}
        }catch(error){if(current(serial))message(error.message||'تعذّر الحفظ.')}
        finally{if(control.isConnected)control.disabled=false}
      }
      const settings=root.querySelector('[data-exam-settings]');
      const getDuration=setupTiming(settings);
      settings.onsubmit=e=>{
        e.preventDefault();
        const form=e.currentTarget;
        const inputs=[...form.querySelectorAll('[data-question]')];
        const revised=inputs.map((fields,i)=>{
          const choice=[...fields.querySelectorAll('[name=choice]')].map(x=>x.value.trim());
          return {...questions[i],prompt:fields.querySelector('[name=prompt]').value.trim(),choices:choice,
            correct:choice[Number(fields.querySelector('[name=correct]').value)],points:Number(fields.querySelector('[name=points]').value)};
        });
        const operation=e.submitter.value;
        void run(e.submitter,operation,{revision:data.revision,duration_minutes:getDuration(),
          opens_at:data.locked?data.opens_at:asRiyadh(form.elements.opening.value),
          closes_at:asRiyadh(form.elements.closing.value),questions:data.locked?questions:revised},
          operation==='publish'?'هل تريدين إتاحة الاختبار للفصول المحددة؟':null);
      };
      const reopen=root.querySelector('[data-exam-reopen]');
      if(reopen)reopen.onsubmit=e=>{
        e.preventDefault();
        void run(e.submitter,'reopen',{student:reopen.elements.student.value,until_at:asRiyadh(reopen.elements.until.value)});
      };
      if(find('toggle'))find('toggle').onclick=e=>{
        const open=examOpen(data);
        void run(e.currentTarget,open?'close_exam':'open_exam',{revision:data.revision},
          open?'هل تريدين إغلاق الاختبار؟ ستبقى الإجابات غير المسلّمة محفوظة.':'هل تريدين فتح الاختبار الآن؟');
      };
      if(find('release'))find('release').onclick=e=>void run(e.currentTarget,'release',{},
        'بعد إتاحة النموذج للطالبات لن تتمكني من فتح محاولة إضافية. هل تريدين المتابعة؟');
    }catch(error){if(current(serial)){render(action('العودة إلى الاختبارات','back'));find('back').onclick=showList;message(error.message||'تعذّر تحميل الاختبار.')}}
  }

  async function openStudent(operation='view'){
    const serial=++generation;
    render(action('العودة إلى الاختبارات','back'));
    find('back').onclick=showList;
    message('جارٍ تحميل الاختبار…');
    try{
      const attempt=await rpc(operation,exam.id);
      if(current(serial))studentView(attempt,serial);
    }catch(error){if(current(serial))message(error.message||'تعذّر فتح الاختبار.')}
  }

  function studentView(attempt,serial){
    const active=attempt.can_continue??(attempt.attempt_id&&!attempt.submitted_at);
    render(`${action('العودة إلى الاختبارات','back')} <h4 dir="ltr">${esc(exam.title)}</h4>
      <p>${durationText(attempt.duration_minutes)} · ${attempt.max_score} درجة</p>
      ${attempt.submitted_at?`<p>${attempt.timed_out?'سُلّم الاختبار تلقائيًا.':'تم تسليم الاختبار.'}
        ${attempt.score==null?'ستظهر الدرجة بعد الإغلاق.':`الدرجة: ${attempt.score} / ${attempt.max_score}`}</p>`:''}
      ${attempt.can_start?action(attempt.attempt_id?'بدء المحاولة الإضافية':'بدء الاختبار','start'):''}
      ${!attempt.attempt_id&&!attempt.can_start?`<p>موعد الاختبار: ${date(attempt.opens_at)} — ${date(attempt.closes_at)}</p>`:''}
      ${attempt.attempt_id&&!attempt.submitted_at&&!active?'<p>الاختبار مغلق. تبقى إجاباتكِ محفوظة ويمكنكِ استكمالها إذا أُعيد فتحه.</p>':''}
      ${active?`${attempt.deadline?'<p><strong role="timer" data-exam-timer></strong></p>':
        '<p>تُحفظ اختياراتكِ تلقائيًا. راجعي إجاباتكِ ثم اضغطي زر التسليم عند الانتهاء.</p>'}
       <p lang="en" dir="ltr">Choose the correct answer.</p>
       <form data-exam-attempt>${questionList(attempt.questions,attempt.answers)}
       <button type="submit" class="action">تسليم الاختبار</button></form>`
       :attempt.questions?`<h5>نموذج الإجابة</h5>${questionList(attempt.questions,attempt.answers,true)}`:''}`);
    find('back').onclick=showList;
    if(find('start'))find('start').onclick=()=>void openStudent('start');
    if(!active)return;
    const form=root.querySelector('[data-exam-attempt]');
    const counter=root.querySelector('[data-exam-timer]');
    const expires=counter?performance.now()+Date.parse(attempt.deadline)-Date.parse(attempt.server_now):null;
    let chain=Promise.resolve();
    let revision=attempt.revision;
    let finishing=false;
    const finishAtDeadline=()=>{
      if(finishing)return;
      finishing=true;
      clearTimer();
      form.querySelectorAll('input,button').forEach(input=>input.disabled=true);
      message('انتهى الوقت. جارٍ التحقق من التسليم التلقائي…');
      void chain.finally(()=>{if(current(serial))void openStudent()});
    };
    const tick=()=>{
      if(!current(serial)){clearTimer();return}
      const seconds=Math.max(0,Math.ceil((expires-performance.now())/1000));
      counter.textContent='الوقت المتبقي: '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      if(!seconds)finishAtDeadline();
    };
    function sync(operation){
      const answers=Object.fromEntries(new FormData(form));
      if(operation==='submit'){
        finishing=true;
        form.querySelectorAll('input,button').forEach(input=>input.disabled=true);
      }
      chain=chain.then(async()=>{
        if(!current(serial))return;
        try{
          const updated=await rpc(operation,exam.id,{attempt_id:attempt.attempt_id,revision,answers});
          if(!current(serial))return;
          revision=updated.revision;
          if(updated.submitted_at){studentView(updated,serial);return}
          message('حُفظت الإجابات.');
        }catch(error){
          if(!current(serial))return;
          message((error.message||'تعذّر الاتصال.')+' أعيدي فتح الاختبار لاستكماله من آخر إجابات محفوظة.');
          if(operation==='submit'){
            finishing=false;
            form.querySelectorAll('input,button').forEach(input=>input.disabled=false);
            if(counter)tick();
          }
        }
      });
    }
    form.onchange=()=>{if(!finishing)sync('save_answers')};
    form.onsubmit=e=>{e.preventDefault();if(!finishing&&window.confirm('هل تريدين تسليم الاختبار الآن؟'))sync('submit')};
    find('back').onclick=()=>void chain.then(()=>{if(current(serial))void showList()});
    if(counter){timer=setInterval(tick,1000);tick()}
  }

  const listing=showList();
  return async id=>{
    await listing;
    const selector='[data-journey-exam="'+CSS.escape(id)+'"] button';
    if(!root.querySelector(selector))await showList();
    const control=root.querySelector(selector);
    if(!control)throw new Error('الاختبار غير متاح.');
    control.click();
  };
}
