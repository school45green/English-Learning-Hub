import {downloadWorkbook, printPrivateTable} from './spreadsheet.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[char]);
const action=(label,id)=>`<button type="button" class="action secondary" data-exam="${id}">${label}</button>`;
const date=value=>value?new Intl.DateTimeFormat('ar-SA',{
  dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Riyadh'
}).format(new Date(value)):'—';
const localTime=value=>value?new Date(new Date(value).getTime()+3*3600000).toISOString().slice(0,16):'';
const asRiyadh=value=>value?new Date(value+':00+03:00').toISOString():null;
const stateLabel={not_started:'لم تبدأ',started:'بدأت',submitted:'سلّمت'};
const status=exam=>!exam.published?'مسودة':exam.released?'مغلق · النموذج متاح':
  Date.now()<Date.parse(exam.opens_at)?'مجدول':Date.now()<Date.parse(exam.closes_at)?'مفتوح':'مغلق';
const table=(headers,rows)=>`<div class="secure-table"><table><thead><tr>${headers.map(h=>`<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${
  rows.map(r=>`<tr>${r.map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('')
}</tbody></table></div>`;

function questionList(questions,answers={},review=false){
  return questions.map((q,i)=>`<fieldset lang="en" dir="ltr">
    <legend>${i+1}. ${esc(q.prompt)} <small>(${esc(q.points)} pt)</small></legend>
    ${q.choices.map(choice=>`<label class="quiz-option"><input type="radio"
      name="${esc(q.id)}" value="${esc(choice)}" ${answers[q.id]===choice?'checked':''}
      ${review?'disabled':''}> ${esc(choice)}</label>`).join('')}
    ${review?`<p>Correct answer: ${esc(q.correct)}</p>`:''}
  </fieldset>`).join('');
}

export function mountOfficialExams(root,rpc,{teacher=false}={}){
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
      render(exams?.length?exams.map((item,index)=>`<div class="secure-card">
        <strong dir="ltr">${esc(item.title)}</strong>
        <p>${esc(item.course)} · ${esc(item.duration_minutes)} دقيقة · ${esc(item.max_score)} درجة · ${status(item)}</p>
        ${action(teacher?'إدارة الاختبار':'فتح الاختبار',index)}
      </div>`).join(''):'<p>لا توجد اختبارات رسمية.</p>');
      exams?.forEach((item,index)=>find(index).onclick=()=>{
        exam=item;
        void (teacher?edit():openStudent());
      });
    }catch{if(current(serial))message('تعذّر تحميل الاختبارات الرسمية.')}
  };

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
      const rows=report.roster.map(p=>[p.full_name,p.class_name,stateLabel[p.status],p.attempt||'—',
        date(p.started_at),date(p.submitted_at),p.score??'—',
        p.history.map(h=>h.attempt+': '+(h.score??'—')).join(' · ')]);
      const analysisHeaders=['السؤال','الإجابات الصحيحة','بلا إجابة','توزيع الخيارات'];
      const analysisRows=report.analysis.map(q=>[q.prompt,q.correct_count,q.blank,
        q.choices.map(c=>c.choice+': '+c.count).join(' · ')]);
      const stats=report.stats;
      render(`${action('العودة إلى الاختبارات','back')} ${action('تحديث النتائج','reload')}
        <h4 dir="ltr">${esc(data.title)}</h4><p dir="ltr">${esc(data.units)}</p>
        <p>${status(data)} · ${esc(data.max_score)} درجة · ${esc(data.classes.join('، '))}</p>
        <details><summary>معاينة الاختبار</summary>
          <p lang="en" dir="ltr">Choose the correct answer.</p>${questionList(questions)}
        </details>
        <form data-exam-settings>
          <h4>المدة والمواعيد · توقيت السعودية</h4>
          <label>المدة بالدقائق <input name="duration" type="number" min="1" max="180" required value="${data.duration_minutes}"></label>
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
        <h4>متابعة الطالبات</h4>
        <p>لم تبدأ: ${report.roster.filter(x=>x.status==='not_started').length} · بدأت: ${report.roster.filter(x=>x.status==='started').length} · سلّمت: ${report.roster.filter(x=>x.status==='submitted').length}</p>
        <p>المتوسط: ${stats.average??'—'} · الأعلى: ${stats.high??'—'} · الأقل: ${stats.low??'—'} · النجاح (50٪ فأكثر): ${stats.pass_pct==null?'—':stats.pass_pct+'٪'}</p>
        ${action('تصدير Excel','excel')} ${action('طباعة النتائج','print')}
        ${table(headers,rows)}
        <details><summary>تحليل كل سؤال</summary>${table(analysisHeaders,analysisRows)}</details>
        ${data.published&&!data.released?`<form data-exam-reopen>
          <h4>إعادة فتح الاختبار لطالبة</h4>
          <label>الطالبة <select name="student" required><option value="">اختاري طالبة</option>${
            report.roster.filter(p=>p.status==='submitted').map(p=>`<option value="${esc(p.id)}">${esc(p.full_name)} · ${esc(p.class_name)}</option>`).join('')
          }</select></label>
          <label>حتى (توقيت السعودية) <input type="datetime-local" name="until" required></label>
          <button type="submit" class="action secondary">إتاحة محاولة إضافية</button>
        </form>`:` `}
        ${data.published&&!data.released?action('إتاحة نموذج الإجابة بعد الإغلاق','release'):''}`);
      find('back').onclick=showList;
      find('reload').onclick=edit;
      const output=[headers,...rows,[],analysisHeaders,...analysisRows];
      find('excel').onclick=()=>downloadWorkbook('English-Test-Units-2-and-3.xlsx',data.title,output);
      find('print').onclick=()=>printPrivateTable(data.title,output);
      async function run(control,operation,values,confirmation){
        if(confirmation&&!window.confirm(confirmation))return;
        control.disabled=true;
        try{
          await rpc(operation,data.id,values);
          if(current(serial)){await edit();message('تم الحفظ.')}
        }catch(error){if(current(serial))message(error.message||'تعذّر الحفظ.')}
        finally{if(control.isConnected)control.disabled=false}
      }
      root.querySelector('[data-exam-settings]').onsubmit=e=>{
        e.preventDefault();
        const form=e.currentTarget;
        const inputs=[...form.querySelectorAll('[data-question]')];
        const revised=inputs.map((fields,i)=>{
          const choice=[...fields.querySelectorAll('[name=choice]')].map(x=>x.value.trim());
          return {...questions[i],prompt:fields.querySelector('[name=prompt]').value.trim(),choices:choice,
            correct:choice[Number(fields.querySelector('[name=correct]').value)],points:Number(fields.querySelector('[name=points]').value)};
        });
        const operation=e.submitter.value;
        void run(e.submitter,operation,{revision:data.revision,duration_minutes:Number(form.elements.duration.value),
          opens_at:data.locked?data.opens_at:asRiyadh(form.elements.opening.value),
          closes_at:asRiyadh(form.elements.closing.value),questions:data.locked?questions:revised},
          operation==='publish'?'هل تريدين نشر الاختبار وفق الموعد المحدد؟':null);
      };
      const reopen=root.querySelector('[data-exam-reopen]');
      if(reopen)reopen.onsubmit=e=>{
        e.preventDefault();
        void run(e.submitter,'reopen',{student:reopen.elements.student.value,until_at:asRiyadh(reopen.elements.until.value)});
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
    const active=attempt.attempt_id&&!attempt.submitted_at;
    render(`${action('العودة إلى الاختبارات','back')} <h4 dir="ltr">${esc(exam.title)}</h4>
      <p>${attempt.duration_minutes} دقيقة · ${attempt.max_score} درجة</p>
      ${attempt.submitted_at?`<p>${attempt.timed_out?'سُلّم الاختبار تلقائيًا.':'تم تسليم الاختبار.'}
        ${attempt.score==null?'ستظهر الدرجة بعد الإغلاق.':`الدرجة: ${attempt.score} / ${attempt.max_score}`}</p>`:''}
      ${attempt.can_start?action(attempt.attempt_id?'بدء المحاولة الإضافية':'بدء الاختبار','start'):''}
      ${!attempt.attempt_id&&!attempt.can_start?`<p>موعد الاختبار: ${date(attempt.opens_at)} — ${date(attempt.closes_at)}</p>`:''}
      ${active?`<p><strong role="timer" data-exam-timer></strong></p><p lang="en" dir="ltr">Choose the correct answer.</p>
       <form data-exam-attempt>${questionList(attempt.questions,attempt.answers)}
       <button type="submit" class="action">تسليم الاختبار</button></form>`
       :attempt.questions?`<h5>نموذج الإجابة</h5>${questionList(attempt.questions,attempt.answers,true)}`:''}`);
    find('back').onclick=showList;
    if(find('start'))find('start').onclick=()=>void openStudent('start');
    if(!active)return;
    const form=root.querySelector('[data-exam-attempt]');
    const counter=root.querySelector('[data-exam-timer]');
    const expires=performance.now()+Date.parse(attempt.deadline)-Date.parse(attempt.server_now);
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
            tick();
          }
        }
      });
    }
    form.onchange=()=>{if(!finishing)sync('save_answers')};
    form.onsubmit=e=>{e.preventDefault();if(!finishing&&window.confirm('هل تريدين تسليم الاختبار الآن؟'))sync('submit')};
    timer=setInterval(tick,1000);
    tick();
  }

  void showList();
}
