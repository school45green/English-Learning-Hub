import {byStudentName,groupLabel,groupOptions,matchesStudent,tableMarkup} from './teacher-tables.js';
import {downloadWorkbook,printPrivateTable} from './spreadsheet.js';

const levels=[
  [0,'🌱','بداية واعدة','Promising Start','Every step counts!'],
  [25,'🦋','فراشة التعلم','Learning Butterfly','Believe in yourself!'],
  [50,'🌸','نجمة الإنجاز','Achievement Star','You’re making great progress!'],
  [75,'💎','جوهرة التميز','Excellence Diamond','You’re almost there!'],
  [100,'👑','ملكة الإنجاز','Achievement Queen','You did it, Queen!']
];
const labels={exams:'الاختبارات',homework:'الواجبات',practice:'التدريبات وأوراق العمل',project:'المشاريع',
  remedial:'الخطط العلاجية',enrichment:'الأنشطة الإثرائية',workbook:'الملزمات التفاعلية',fluency:'آفاق الطلاقة',mirror:'مرآة التعلم'};
const levelFor=value=>value==null?null:levels.findLast(([min])=>value>=min);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const pct=x=>x==null?'—':x+'٪';
const date=value=>new Intl.DateTimeFormat('ar-SA',{timeZone:'Asia/Riyadh',dateStyle:'medium'}).format(new Date(value));
const button=(label,id)=>`<button type="button" class="action secondary" data-journey="${id}">${label}</button>`;

const points=[[70,243],[229,211],[380,164],[553,103],[729,57]];
function trailAt(progress){
  const scale=Math.min(100,Math.max(0,progress))/25;
  const index=Math.min(3,Math.floor(scale));
  const t=scale-index;
  return {x:points[index][0]+(points[index+1][0]-points[index][0])*t,
    y:points[index][1]+(points[index+1][1]-points[index][1])*t+13*Math.sin(Math.PI*t)};
}
function sceneMarkup(progress){
  const point=trailAt(progress??0);
  return `<div class="journey-scene" aria-hidden="true"><canvas width="800" height="290"></canvas>
    <span class="journey-cloud cloud-one">☁</span><span class="journey-cloud cloud-two">☁</span>
    <span class="journey-spark spark-one">✦</span><span class="journey-spark spark-two">✧</span>
    <span class="journey-flower">✿</span><span class="journey-peak">🏆</span>
    <img class="journey-avatar" src="assets/journey-avatar.webp" alt="" width="160" height="160"
      style="--x:${point.x/8}%;--y:${point.y/2.9}%">
    ${levels.map(([n,e],i)=>`<span class="journey-trail-stop" style="--x:${points[i][0]/8}%;--y:${points[i][1]/2.9}%">${e}</span>`).join('')}
  </div>`;
}
function paintScene(canvas,progress){
  const p=canvas.getContext('2d');
  function mountain(fill,peaks){
    p.beginPath();p.moveTo(0,290);
    for(const [x,y] of peaks)p.lineTo(x,y);
    p.lineTo(800,290);p.fillStyle=fill;p.fill();
  }
  mountain('#d9cbf3',[[0,220],[123,166],[223,204],[384,70],[488,152],[731,30],[800,97]]);
  mountain('#bde7dd',[[0,266],[155,212],[300,245],[457,139],[599,211],[754,96],[800,125]]);
  mountain('#a5d7c8',[[0,265],[170,261],[317,277],[473,204],[621,246],[800,160]]);
  function drawPortion(end,color,width){
    p.beginPath();p.lineWidth=width;p.strokeStyle=color;p.lineCap='round';p.lineJoin='round';
    const start=trailAt(0);p.moveTo(start.x,start.y);
    for(let n=0;n<=end;n+=.5){const d=trailAt(n);p.lineTo(d.x,d.y);}
    p.stroke();
  }
  drawPortion(100,'#fbf7eb',17);drawPortion(100,'#ae86ba',7);
  if(progress>0)drawPortion(progress,'#dfaa34',8);
}
function taskList(tasks,student=false){
  if(!tasks.length)return '<p>لا توجد مهام متبقية حاليًا.</p>';
  return '<ul class="journey-tasks">'+tasks.map((item,i)=>`<li><div><b dir="auto">${esc(item.title)}</b>
  <small>${esc(labels[item.section]||item.section)} · ${item.state==='working'?'قيد التنفيذ':'لم تبدأ'}</small></div>
  ${student&&item.actionable?button('انتقلي للمهمة','task-'+i):student?'<small>غير متاحة للحل الآن</small>':''}</li>`).join('')+'</ul>';
}

function certificate(name,award){
  const canvas=document.createElement('canvas');canvas.width=1400;canvas.height=990;
  const ctx=canvas.getContext('2d');
  const colors=ctx.createLinearGradient(0,0,1400,990);
  colors.addColorStop(0,'#f5e8fa');colors.addColorStop(.48,'#fffaf0');colors.addColorStop(1,'#d8f5e9');
  ctx.fillStyle=colors;ctx.fillRect(0,0,1400,990);ctx.lineWidth=5;ctx.strokeStyle='#a97b2b';
  ctx.strokeRect(48,48,1304,894);ctx.lineWidth=1.5;ctx.strokeRect(66,66,1268,858);
  ctx.textAlign='center';ctx.fillStyle='#54365c';
  const write=(text,y,font,direction='rtl')=>{ctx.direction=direction;ctx.font=font;ctx.fillText(text,700,y,1200);};
  write('الثانوية الخامسة والأربعون',163,'34px sans-serif');
  write('English Learning Hub',218,'bold 39px Georgia','ltr');
  write('✦',320,'64px sans-serif');
  write('شهادة ملكة الإنجاز',436,'bold 67px sans-serif');
  write('Achievement Queen',506,'bold 41px Georgia','ltr');
  write(name,632,'bold 54px sans-serif');
  write('لإكمال جميع المهام التعليمية المطلوبة ضمن رحلة التميز',709,'31px sans-serif');
  write('المعلمة حكيمة المطيري',815,'bold 31px sans-serif');
  write(date(award.date),874,'27px sans-serif');
  canvas.toBlob(blob=>{
    if(!blob)return;
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download='Journey-to-Excellence-Certificate.png';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
  },'image/png');
}

export function journeyCard(root,{rpc,name='',family=false,navigate,awardsRoot=null}){
  if(!root)return null;
  let pending=false,lastPercent=null,first=true,detailsOpen=false,lastData='';
  async function refresh(){
    if(!root.isConnected||pending)return;
    pending=true;
    try{
      const d=await rpc(family?'family':'student');
      if(!root.isConnected||!d)return;
      const dataKey=JSON.stringify(d);
      if(lastData===dataKey)return;
      lastData=dataKey;
      const current=levelFor(d.percent);
      const celebration=(first?d.awards.some(a=>a.level===100&&Date.now()-Date.parse(a.date)<180000):d.percent!=null&&levelFor(lastPercent)?.[0]!==current[0]&&d.percent>(lastPercent??-1));
      const earned=new Set(d.awards.map(a=>a.level)),queen=d.awards.find(a=>a.level===100);
      detailsOpen=root.querySelector('[data-journey-remaining]')?.open??detailsOpen;
      root.innerHTML=`<article class="journey-card${celebration?' journey-celebrate':''}">
      <div class="journey-heading"><div><h3>🏆 رحلتي نحو التميز</h3><small lang="en" dir="ltr">Journey to Excellence</small></div>
      ${d.percent==null?'':`<strong class="journey-percent">${d.percent}٪</strong>`}</div>
      ${sceneMarkup(d.percent)}
      <div class="journey-body"><h4>${esc(name)}</h4>
      ${current?`<p class="journey-level">${current[1]} ${current[2]} <span lang="en" dir="ltr">${current[3]}</span></p>
        <progress max="100" value="${d.percent}" aria-label="إنجاز المهام التعليمية"></progress>`:'<p>ستبدأ رحلتكِ عند إسناد أول مهمة تعليمية.</p>'}
      <p lang="en" dir="ltr">${current?.[4]||'Your journey is about to begin!'}</p>
      <p class="journey-note">المؤشر يقيس إكمال المهام التعليمية.</p>
      <dl class="journey-counts">${[['المطلوبة',d.total],['المنجزة',d.done],['المتبقية',d.remaining],['قيد التنفيذ',d.working]]
        .map(([label,count])=>`<div><dt>${label}</dt><dd>${count}</dd></div>`).join('')}</dl>
      <h4>شاراتي</h4><ul class="journey-badges">${levels.map(([key,em,ar])=>`<li data-earned="${earned.has(key)}">${em} ${ar}
        <span class="journey-sr">${earned.has(key)?'مكتسبة':'لم تُكتسب'}</span></li>`).join('')}</ul>
      ${queen?button('تحميل شهادة ملكة الإنجاز','certificate'):''}
      ${Object.keys(d.sections).length?`<details><summary>الإنجاز حسب القسم</summary><div class="journey-breakdown">
        ${Object.entries(d.sections).map(([key,item])=>`<label>${esc(labels[key]||key)} · ${item.done} / ${item.total}
          <meter min="0" max="100" value="${item.percent}"></meter><small>${item.percent}٪</small></label>`).join('')}</div></details>`:''}
      ${d.total?`<details data-journey-remaining ${detailsOpen?'open':''}><summary>المهام المتبقية (${d.remaining})</summary>
        ${taskList(d.tasks,!family)}</details>`:''}<p data-journey-message role="status"></p></div></article>`;
      paintScene(root.querySelector('canvas'),d.percent??0);
      if(!first&&lastPercent!=null&&d.percent!=null&&lastPercent!==d.percent&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        const keyframes=Array.from({length:18},(_,i)=>{
          const p=trailAt(lastPercent+(d.percent-lastPercent)*i/17);
          return {left:p.x/8+'%',top:p.y/2.9+'%'};
        });
        root.querySelector('.journey-avatar').animate(keyframes,{duration:900,easing:'ease-in-out'});
      }
      if(queen)root.querySelector('[data-journey=certificate]').onclick=()=>certificate(name,queen);
      if(awardsRoot?.isConnected&&d.awards.length){
        awardsRoot.innerHTML='<h4>شارات رحلة التميز</h4><ul class="journey-badges">'+d.awards.map(item=>{
          const badge=levelFor(item.level);
          return `<li data-earned="true">${badge[1]} ${badge[2]} · ${date(item.date)}</li>`;
        }).join('')+'</ul>'+(queen?button('تحميل شهادة ملكة الإنجاز','certificate'):'');
        if(queen)awardsRoot.querySelector('[data-journey=certificate]').onclick=()=>certificate(name,queen);
      }
      root.querySelectorAll('[data-journey^="task-"]').forEach(el=>{el.onclick=async()=>{
        try{await navigate(d.tasks[Number(el.dataset.journey.slice(5))]);}
        catch{root.querySelector('[data-journey-message]').textContent='تعذّر فتح المهمة الآن. أعيدي فتح القسم.';}
      };});
      lastPercent=d.percent;first=false;
    }catch{
      if(root.isConnected&&!root.querySelector('.journey-card'))root.textContent='تعذّر تحميل رحلة التميز.';
    }finally{pending=false;}
  }
  void refresh();
  const timer=setInterval(()=>{
    if(!root.isConnected){clearInterval(timer);return;}
    if(!root.hidden&&!document.hidden)void refresh();
  },45000);
  return refresh;
}

export async function journeyReport(root,rpc,{allowExport=false}={}){
  if(!root)return;
  root.innerHTML='<h4>متابعة رحلة التميز</h4><p role="status">جارٍ تحميل نسب الإنجاز…</p>';
  let data;
  try{data=await rpc('staff');}
  catch{if(root.isConnected)root.lastElementChild.textContent='تعذّر تحميل متابعة رحلة التميز.';return;}
  if(!root.isConnected||!Array.isArray(data))return;
  const groups=[...new Map(data.map(s=>[s.group,{id:s.group,name:s.group_name,grade:s.grade}])).values()];
  const grades=[...new Set(groups.map(s=>s.grade))].sort(byStudentName);
  root.innerHTML=`<h4>متابعة رحلة التميز</h4><div class="table-filters">
    <label>المرحلة <select data-journey-grade><option value="">كل المراحل</option>${grades.map(x=>`<option>${esc(x)}</option>`).join('')}</select></label>
    <label>الشعبة <select data-journey-group>${groupOptions(groups)}</select></label>
    <label>بحث باسم الطالبة <input type="search" data-journey-search></label>
    <label><input type="checkbox" data-journey-follow> متابعة من أنجزن أقل من 50٪</label></div>
    ${allowExport?button('تصدير Excel','excel')+' '+button('طباعة التقرير','print'):''}
    <div data-journey-stats></div><div data-journey-table></div><div data-journey-detail></div>`;
  const grade=root.querySelector('[data-journey-grade]'),group=root.querySelector('[data-journey-group]');
  const search=root.querySelector('[data-journey-search]'),follow=root.querySelector('[data-journey-follow]');
  const headers=['الطالبة','الشعبة','نسبة الإنجاز','المستوى','المطلوبة','المنجزة','المتبقية','قيد التنفيذ'];
  const sectionHeaders=['الشعبة','متوسط النسبة','الطالبات ذوات مهام',...levels.map(x=>x[2])];
  const row=s=>[s.name,groupLabel(s.group_name),pct(s.percent),levelFor(s.percent)?.[2]||'لا توجد مهام',s.total,s.done,s.remaining,s.working];
  let result,detailVersion=0;
  const draw=()=>{
    detailVersion++;
    const selected=data.filter(s=>(!grade.value||s.grade===grade.value)&&(!group.value||s.group===group.value)
      &&matchesStudent(s.name,search.value)&&(!follow.checked||s.percent!=null&&s.percent<50)).sort((a,b)=>byStudentName(a.name,b.name));
    const withTasks=selected.filter(s=>s.percent!=null);
    const mean=p=>p.length?Math.round(p.reduce((n,s)=>n+s.percent,0)/p.length):null;
    const counts=p=>levels.map(([n])=>p.filter(s=>levelFor(s.percent)?.[0]===n).length);
    const classes=groups.filter(g=>selected.some(s=>s.group===g.id)).map(g=>{
      const p=withTasks.filter(s=>s.group===g.id);return [groupLabel(g.name),pct(mean(p)),p.length,...counts(p)];
    });
    result=[headers,...selected.map(row),[],sectionHeaders,...classes];
    root.querySelector('[data-journey-stats]').innerHTML=`<p>متوسط الإنجاز ${pct(mean(withTasks))} · ${withTasks.length} طالبة لديهن مهام</p>
      <div class="journey-breakdown">${counts(withTasks).map((x,i)=>`<label>${levels[i][1]} ${levels[i][2]}
      <meter min="0" max="${Math.max(1,withTasks.length)}" value="${x}"></meter><small>${x}</small></label>`).join('')}</div>
      ${tableMarkup(sectionHeaders,classes)}`;
    root.querySelector('[data-journey-table]').innerHTML=tableMarkup(headers,selected.map(row));
    const detail=root.querySelector('[data-journey-detail]');
    detail.innerHTML=`<label>تفاصيل المهام المتبقية <select><option value="">اختاري طالبة</option>
      ${selected.map(s=>`<option value="${esc(s.id)}">${esc(s.name)} · ${esc(groupLabel(s.group_name))}</option>`).join('')}</select></label><div role="status"></div>`;
    detail.querySelector('select').onchange=async e=>{
      const version=++detailVersion;
      const area=detail.lastElementChild;
      const student=e.target.value;
      if(!student){area.replaceChildren();return;}
      area.textContent='جارٍ التحميل…';
      try{
        const d=await rpc('detail',{student});
        if(version===detailVersion&&area.isConnected)area.innerHTML=taskList(d.tasks);
      }catch{if(version===detailVersion)area.textContent='تعذّر تحميل تفاصيل المهام.';}
    };
  };
  grade.onchange=()=>{group.innerHTML=groupOptions(groups.filter(g=>!grade.value||g.grade===grade.value));draw();};
  group.onchange=draw;search.oninput=draw;follow.onchange=draw;draw();
  if(allowExport){
    root.querySelector('[data-journey=print]').onclick=()=>printPrivateTable('متابعة رحلة التميز',result);
    root.querySelector('[data-journey=excel]').onclick=()=>downloadWorkbook('Journey-to-Excellence.xlsx','متابعة رحلة التميز',result);
  }
}
