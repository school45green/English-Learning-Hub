import {printPrivateTable} from './spreadsheet.js';

const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=new Intl.DateTimeFormat('ar-SA-u-ca-gregory',{dateStyle:'medium',timeZone:'Asia/Riyadh'});
const date=s=>fmt.format(new Date(s+'T12:00:00Z'));
const period=d=>d.from===d.through?date(d.from):date(d.from)+' – '+date(d.through);
const medals=['🥇','🥈','🥉'];
function placements(rows){
  if(!rows?.length)return '<p>تظهر المراكز بعد تسجيل أول دخول فعلي خلال الأسبوع.</p>';
  const card=r=>`<li class="star-place" data-place="${Number(r.place)}"><span aria-hidden="true">${medals[r.place-1]||'✦'}</span><strong>المركز ${Number(r.place)}</strong><b>${r.name?e(r.name):'نجمة الأسبوع'}</b>${r.name?`<small>نسبة الدخول ${Number(r.percent)}٪</small>`:''}</li>`;
  return '<ol class="star-podium">'+rows.filter(r=>r.place<4).map(card).join('')+'</ol><ol class="star-grid" start="4">'+rows.filter(r=>r.place>=4).map(card).join('')+'</ol>';
}
function mountPublicStars(root,rpc){
  let seq=0;
  async function refresh(){
    const n=++seq;
    try{
      const d=await rpc('hub_stars_board',{});
      if(n!==seq)return;
      root.hidden=!d?.visible;
      if(root.hidden){root.replaceChildren();return}
      root.innerHTML=`<div class="star-header"><span aria-hidden="true">👑 ✦ 🏆 ✦</span><h2>نجمات التفاعل الرقمي</h2><p lang="en" dir="ltr">Top 10 Active Students</p></div>
        <h3>ترتيب الأسبوع الجاري</h3><p>${period(d)} · توقيت السعودية</p>${placements(d.top)}
        ${d.previous_top?.length?`<details><summary>🏅 نجمات الأسبوع السابق · ${date(d.previous_week)}</summary>${placements(d.previous_top)}</details>`:''}
        <p class="star-invite">كوني إحدى نجمات الأسبوع القادم.</p>`;
    }catch{if(n===seq){root.hidden=true;root.replaceChildren()}}
  }
  void refresh();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
  setInterval(()=>{if(!document.hidden)void refresh()},60000);
  return refresh;
}
function mountTeacherStars(root,rpc,refresh){
  root.innerHTML='<div class="flex"><label>الفترة <select data-period></select></label><button class="action secondary" type="button" data-visible disabled>إظهار الإعلان أو إخفاؤه</button><label data-cert hidden>الفائزة <select></select></label><button class="action secondary" type="button" data-print hidden>طباعة شهادة التميز</button></div><p role="status" data-status></p><div class="secure-table" data-stats></div>';
  const find=k=>root.querySelector('[data-'+k+']');
  const selector=find('period'),visibility=find('visible'),print=find('print'),cert=find('cert'),winner=cert.querySelector('select'),status=find('status');
  let data;
  async function load(week,visible=null){
    selector.disabled=visibility.disabled=true;
    try{
      const result=await rpc('hub_stars_teacher',{p_week:week||null,p_visible:visible});
      if(!root.isConnected)return;
      data=result;
      selector.innerHTML=`<option value="${e(data.current)}">الأسبوع الجاري</option>`+data.archives.map(w=>`<option value="${e(w)}">أسبوع ${date(w)}</option>`).join('');
      selector.value=data.week;
      const winners=data.rows.filter(r=>r.place<=10&&r.days>0);
      cert.hidden=print.hidden=data.week===data.current||!winners.length;
      winner.innerHTML=winners.map(r=>`<option value="${Number(r.place)}">${e(r.full_name)}</option>`).join('');
      visibility.textContent=data.visible?'إخفاء الإعلان':'إظهار الإعلان';
      status.textContent=period(data)+' · '+data.rows.length+' طالبة';
      const headings=['الترتيب','الطالبة','الفصل','أيام الدخول','الأنشطة المكتملة','نسبة الدخول'];
      find('stats').innerHTML='<table><thead><tr>'+headings.map(x=>`<th scope="col">${x}</th>`).join('')+'</tr></thead><tbody>'+
        data.rows.map(r=>'<tr>'+[r.place,r.full_name,r.class_name,r.days,r.completed,r.percent+'٪'].map(x=>`<td>${e(x)}</td>`).join('')+'</tr>').join('')+'</tbody></table>';
      if(visible!==null)void refresh();
    }catch(err){status.textContent=err.message||'تعذّر جلب الإحصائيات.'}
    finally{selector.disabled=false;visibility.disabled=!data}
  }
  selector.onchange=()=>load(selector.value);
  visibility.onclick=()=>load(selector.value,!data.visible);
  print.onclick=()=>{
    const r=data.rows.find(x=>x.place===Number(winner.value));
    if(r)printPrivateTable('شهادة تميز رقمي — نجمات التفاعل الرقمي',[
      ['الثانوية الخامسة والأربعون','English Learning Hub'],['الطالبة المتميزة',r.full_name],
      ['الفصل',r.class_name],['المركز',r.place],['نسبة الدخول',r.percent+'٪'],['الفترة',period(data)],['المعلمة','حكيمة المطيري']
    ]);
  };
  void load(null);
}
function mountFamilyStars(root,rpc,invite,pin){
  root.innerHTML='<h4>الموافقة على عرض الاسم المختصر</h4><p>تتيح الموافقة عرض الاسم الأول وحرف من اسم العائلة ونسبة الدخول إذا حققت الطالبة أحد المراكز العشرة. يمكنكِ سحب الموافقة في أي وقت.</p><div class="flex"><button type="button" class="action" data-allow="yes" disabled>أوافق على عرض الاسم المختصر</button><button type="button" class="action secondary" data-allow="no" disabled>سحب الموافقة</button></div><p role="status"></p>';
  const status=root.querySelector('[role=status]'),buttons=[...root.querySelectorAll('[data-allow]')];
  async function sync(allow){
    buttons.forEach(b=>b.disabled=true);status.textContent='جارٍ التحقق…';
    try{
      const d=await rpc('hub_stars_family',{p_invite:invite,p_pin:pin,p_allow:allow});
      if(!d)throw Error('تعذّر التحقق. افتحي دعوة الأسرة مجددًا.');
      status.textContent=d.approved?'الموافقة مسجلة.':'الاسم المختصر غير متاح للنشر.';
      buttons[0].disabled=d.approved;buttons[1].disabled=!d.approved;
    }catch(err){status.textContent=err.message;buttons.forEach(b=>b.disabled=false)}
  }
  for(const b of buttons)b.onclick=()=>sync(b.dataset.allow==='yes');
  void sync(null);
}

export {mountPublicStars,mountTeacherStars,mountFamilyStars};
