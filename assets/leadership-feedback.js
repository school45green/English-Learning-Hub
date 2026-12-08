const roles={principal:'المديرة',vice_principal:'الوكيلة'};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const stamp=at=>new Intl.DateTimeFormat('ar-SA-u-ca-gregory',{timeZone:'Asia/Riyadh',dateStyle:'medium',timeStyle:'short'}).format(new Date(at));
const roleTitle=role=>'رؤية '+roles[role];
export const leadershipFeedbackTile=['✒️','مرئيات القيادة المدرسية'];
const buttons=(action,title,type='button')=>`<button type="${type}" class="action secondary" data-lead-feedback="${action}">${title}</button>`;
const roleOptions=()=>Object.entries(roles).map(([key,title])=>`<option value="${key}">${title}</option>`).join('');
function entryCards(entries){
  return entries.length?entries.map(entry=>`<article class="lead-feedback-entry">
    <div><strong>${esc(entry.author)}</strong><time datetime="${esc(entry.at)}">${esc(stamp(entry.at))}</time></div>
    <p dir="auto">${esc(entry.body)}</p></article>`).join(''):'<p>لا توجد آراء محفوظة حتى الآن.</p>';
}

export async function mountLeadershipFeedback(root,rpc,role){
  const heading=roleTitle(role);
  root.className='lead-feedback';
  root.innerHTML=`<header class="lead-feedback-head"><span aria-hidden="true">✒</span><div><h4>${heading}</h4>
    <p lang="en" dir="ltr">Leadership Feedback</p></div></header>
    <p role="status" data-lead-message>جارٍ تحميل المرئيات…</p><div data-lead-content></div>`;
  const status=root.querySelector('[data-lead-message]');
  const content=root.querySelector('[data-lead-content]');
  try{
    const data=await rpc('own');
    if(!root.isConnected)return;
    if(data.role!==role)throw new Error('تعذّر التحقق من الحساب.');
    status.textContent='';
    content.innerHTML=`<form><p>${data.name?esc(data.name)+' · '+roles[role]:'بانتظار ضبط اسم الحساب من المعلمة.'}</p>
      <label>رأيكِ وملاحظاتكِ وتوجيهاتكِ <textarea name="body" dir="auto" rows="7" required maxlength="8000" ${data.name?'':'disabled'}></textarea></label>
      <button class="action" type="submit" ${data.name?'':'disabled'}>إرسال الرأي</button></form>
      <h4>آراؤكِ السابقة</h4><div data-lead-entries>${entryCards(data.entries)}</div>`;
    const form=content.querySelector('form');
    let pendingId=null,pendingText='';
    form.onsubmit=async event=>{
      event.preventDefault();
      const text=form.elements.body.value.trim();
      if(!text){status.textContent='اكتبي رأيكِ قبل الإرسال.';return;}
      if(!pendingId||pendingText!==text){pendingId=crypto.randomUUID();pendingText=text;}
      const submit=event.submitter;
      submit.disabled=true;form.elements.body.readOnly=true;
      status.textContent='جارٍ إرسال الرأي…';
      try{
        const result=await rpc('send',{body:text,request:pendingId});
        if(!form.isConnected||result.role!==role)return;
        form.reset();pendingId=null;pendingText='';
        content.querySelector('[data-lead-entries]').innerHTML=entryCards(result.entries);
        status.textContent='شكرًا لكِ على وقتكِ وتوجيهاتكِ. حُفظ رأيكِ ووصل إلى المعلمة.';
      }catch{if(form.isConnected)status.textContent='تعذّر إرسال الرأي. يمكنكِ إعادة المحاولة.';}
      finally{submit.disabled=false;form.elements.body.readOnly=false;}
    };
  }catch{if(root.isConnected)status.textContent='تعذّر تحميل المرئيات. أعيدي فتح رابط حسابكِ.';}
}

export function watchLeadershipFeedback(tile,rpc){
  if(!tile)return;
  const badge=document.createElement('small');
  badge.className='lead-feedback-badge';badge.hidden=true;badge.setAttribute('aria-live','polite');
  tile.append(badge);
  let previous=-1;
  async function check(){
    if(!tile.isConnected){clearInterval(timer);return;}
    if(document.hidden)return;
    try{
      const data=await rpc('teacher_status');
      if(!tile.isConnected||!data)return;
      const total=Object.keys(roles).reduce((n,role)=>n+(data[role]?.unread||0),0);
      if(total===previous)return;
      badge.textContent=total?'🔔 '+total+' جديد':'';
      badge.hidden=total===0;previous=total;
    }catch{/* Keep the previous badge on a temporary request failure. */}
  }
  const timer=setInterval(check,30000);
  void check();
}

function printFeedback(role,entries){
  const title='مرئيات '+roles[role]+' · شواهد الأداء الوظيفي';
  const frame=document.createElement('iframe');
  frame.style.cssText='position:fixed;width:1px;height:1px;border:0;inset:auto 0 0 auto';
  frame.title='معاينة طباعة مرئيات القيادة';
  frame.setAttribute('sandbox','allow-same-origin allow-modals');
  frame.onload=()=>{
    frame.contentWindow.addEventListener('afterprint',()=>frame.remove(),{once:true});
    frame.contentWindow.focus();frame.contentWindow.print();
  };
  frame.srcdoc=`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>${esc(title)}</title>
    <style>@page{size:A4;margin:17mm}body{font:15px system-ui;color:#15372d}header{border-bottom:3px solid #b9934a;padding-bottom:12px}
    h1,h2,p{margin:7px 0}.lead-feedback-entry{border:1px solid #c6cdbf;margin:14px 0;padding:12px}
    .lead-feedback-entry div{break-after:avoid}.lead-feedback-entry time{display:block;font-size:.85em;margin-top:5px}
    .lead-feedback-entry p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6}.footer{margin-top:22px}</style>
    <header><p>الثانوية الخامسة والأربعون · English Learning Hub</p><h1>${esc(title)}</h1></header>
    ${entryCards(entries)}<p class="footer">إعداد المعلمة حكيمة المطيري</p></html>`;
  document.body.append(frame);
}

// Canvas preserves Arabic shaping in the downloadable PDF on mobile and desktop.
async function feedbackPdf(role,entries){
  const pages=[];
  const width=1120,height=1584, right=1044,left=72;
  let canvas,ctx,y;
  const text=(value,at,size=28,bold=false,direction='rtl')=>{
    ctx.direction=direction;ctx.textAlign='right';ctx.fillStyle='#15372d';
    ctx.font=(bold?'bold ':'')+size+'px Arial, sans-serif';ctx.fillText(value,right,at,right-left);
  };
  function page(){
    canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    ctx=canvas.getContext('2d');pages.push(canvas);
    ctx.fillStyle='#fffdf8';ctx.fillRect(0,0,width,height);
    ctx.strokeStyle='#ba954d';ctx.lineWidth=3;ctx.strokeRect(38,38,width-76,height-76);
    text('الثانوية الخامسة والأربعون',111,32,true);
    text('English Learning Hub',154,25,false,'ltr');
    text('مرئيات '+roles[role]+' · شواهد الأداء الوظيفي',225,40,true);
    ctx.fillStyle='#c3a56d';ctx.fillRect(left,252,right-left,3);
    text('إعداد المعلمة حكيمة المطيري',1501,24);
    ctx.textAlign='left';ctx.fillText(String(pages.length),left,1501);y=318;
  }
  function lines(body,fontSize){
    ctx.font=fontSize+'px Arial, sans-serif';
    const max=right-left;
    return body.split(/\r?\n/).flatMap(paragraph=>{
      const result=[];let current='';
      for(const word of paragraph.split(/\s+/)){
        const proposed=(current?current+' ':'')+word;
        if(ctx.measureText(proposed).width<=max){current=proposed;continue;}
        if(current)result.push(current);
        current='';
        for(const char of word){
          if(ctx.measureText(current+char).width>max){result.push(current);current='';}
          current+=char;
        }
      }
      result.push(current);return result;
    });
  }
  page();
  for(const entry of entries){
    if(y>1360)page();
    text(entry.author+' · '+roles[role],y,30,true);y+=43;
    text(stamp(entry.at)+' · توقيت السعودية',y,23);y+=50;
    for(const line of lines(entry.body,29)){
      if(y>1423){page();text(entry.author+' · تابع',y,26,true);y+=46;}
      text(line,y,29,false,/^[A-Za-z0-9]/.test(line)?'ltr':'rtl');y+=43;
    }
    y+=32;
  }
  const pdf=await rasterPdf(pages);
  const link=document.createElement('a');
  const url=URL.createObjectURL(pdf);link.href=url;link.download='Leadership-Feedback-'+role+'.pdf';
  link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
async function rasterPdf(pages){
  const parts=[],offsets=[0],encoder=new TextEncoder();
  let length=0;
  function append(data){const bytes=typeof data==='string'?encoder.encode(data):data;parts.push(bytes);length+=bytes.byteLength;}
  function open(id){offsets[id]=length;append(id+' 0 obj\n');}
  function object(id,value){open(id);append(value+'\nendobj\n');}
  append('%PDF-1.4\n% document\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>(i*3+3)+' 0 R').join(' ')}] >>`);
  for(const [i,canvas] of pages.entries()){
    const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.87));
    if(!jpeg)throw new Error('تعذّر إعداد صفحة التقرير.');
    const bytes=new Uint8Array(await jpeg.arrayBuffer()),id=3+i*3;
    object(id,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`);
    open(id+1);
    append(`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.byteLength} >>\nstream\n`);
    append(bytes);append('\nendstream\nendobj\n');
    const paint='q\n595.28 0 0 841.89 0 0 cm\n/Im Do\nQ\n';
    object(id+2,`<< /Length ${paint.length} >>\nstream\n${paint}endstream`);
  }
  const xref=length;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for(const offset of offsets.slice(1))append(String(offset).padStart(10,'0')+' 00000 n \n');
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts,{type:'application/pdf'});
}

export async function mountTeacherFeedback(root,rpc){
  root.className='lead-feedback';
  root.innerHTML=`<p role="status" data-lead-message></p>
    ${Object.keys(roles).map(role=>`<details data-lead-role="${role}"><summary>${roleTitle(role)} <small></small></summary>
      <div data-lead-entries></div>${buttons('print','طباعة التقرير')}${buttons('pdf','تحميل PDF')}</details>`).join('')}`;
  const status=root.querySelector('[data-lead-message]');
  async function counts(){
    try{
      const data=await rpc('teacher_status');
      if(!root.isConnected||!data)return;
      for(const branch of root.querySelectorAll('details')){
        const n=data[branch.dataset.leadRole]?.unread||0;
        branch.querySelector('small').textContent=n?'🔔 '+n+' جديد':'';
      }
    }catch{}
  }
  for(const branch of root.querySelectorAll('details')){
    const role=branch.dataset.leadRole,area=branch.querySelector('[data-lead-entries]');
    const print=branch.querySelector('[data-lead-feedback=print]'),pdf=branch.querySelector('[data-lead-feedback=pdf]');
    print.disabled=true;pdf.disabled=true;
    let generation=0;
    branch.ontoggle=async()=>{
      if(!branch.open){generation++;return;}
      const serial=++generation;
      print.disabled=true;pdf.disabled=true;
      area.textContent='جارٍ تحميل الآراء…';
      try{
        const {entries}=await rpc('teacher_list',{role});
        if(!root.isConnected||serial!==generation)return;
        area.innerHTML=entryCards(entries);
        print.disabled=!entries.length;pdf.disabled=!entries.length;
        print.onclick=()=>printFeedback(role,entries);
        pdf.onclick=async()=>{
          pdf.disabled=true;status.textContent='';
          try{await feedbackPdf(role,entries);}
          catch{status.textContent='تعذّر تحميل التقرير.';}
          finally{pdf.disabled=false;}
        };
        if(entries.length)void rpc('teacher_seen',{role,id:entries[0].id}).then(counts).catch(()=>{});
      }catch{if(serial===generation)area.textContent='تعذّر تحميل الآراء.';}
    };
  }
  const timer=setInterval(()=>{if(!root.isConnected)clearInterval(timer);else if(!document.hidden)void counts();},30000);
  await counts();
}

export async function mountLeadershipSettings(root,feedback,pins){
  root.className='lead-feedback';
  root.innerHTML=`<h4>أسماء صاحبات الحسابات</h4><div data-lead-names>
    ${Object.keys(roles).map(key=>`<label>اسم ${roles[key]} <input data-name-role="${key}" maxlength="120" autocomplete="off"></label>
      ${buttons(key,'حفظ الاسم')}`).join('')}</div>
    <h4>روابط مؤقتة برمز رباعي</h4><p>يُستخدم الرابط المؤقت مرة واحدة خلال 20 دقيقة. أرسلي الرابط والرمز لصاحبة الحساب على انفراد.</p>
    <label>الحساب <select data-pin-role>${roleOptions()}</select></label>
    ${buttons('issue','إصدار رابط ورمز جديد')}${buttons('revoke','إلغاء الرمز والجلسة المؤقتة')}
    <p role="status" data-pin-state></p><div data-pin-result></div><p role="status" data-prefs-notice></p>`;
  const status=root.querySelector('[data-prefs-notice]');
  const state=root.querySelector('[data-pin-state]'),result=root.querySelector('[data-pin-result]');
  const role=root.querySelector('[data-pin-role]');
  async function statusForPin(){
    try{
      const data=await pins('status');
      if(!root.isConnected)return;
      const item=data?.[role.value];
      state.textContent=item?.active?'رابط مؤقت ساري حتى '+stamp(item.expires):item?.used?'استُخدم آخر رابط مؤقت.':'لا يوجد رمز مؤقت ساري.';
    }catch{state.textContent='تعذّر تحميل حالة الرابط المؤقت.';}
  }
  role.onchange=()=>{result.replaceChildren();void statusForPin();};
  for(const key of Object.keys(roles)){
    const input=root.querySelector('[data-name-role='+key+']');
    const save=root.querySelector('[data-lead-feedback='+key+']');
    save.onclick=async()=>{
      save.disabled=true;
      try{await feedback('teacher_name',{role:key,name:input.value});status.textContent='حُفظ اسم '+roles[key]+'.';}
      catch(e){status.textContent=e.message||'تعذّر حفظ الاسم.';}
      finally{save.disabled=false;}
    };
  }
  for(const key of ['issue','revoke']){
    const control=root.querySelector('[data-lead-feedback='+key+']');
    control.onclick=async()=>{
      const selected=role.value;
      const controls=[...root.querySelectorAll('[data-lead-feedback=issue],[data-lead-feedback=revoke]')];
      controls.forEach(button=>button.disabled=true);role.disabled=true;status.textContent='';result.replaceChildren();
      try{
        const output=await pins(key,{role:selected});
        if(!root.isConnected)return;
        if(key==='issue'){
          const link=new URL(location.pathname,location.origin);
          link.hash='school-lead-pin='+output.invite;
          result.innerHTML=`<label>الرابط المؤقت <input dir="ltr" readonly value="${esc(link.href)}"></label>
            <p>الرمز الرباعي <strong dir="ltr">${esc(output.pin)}</strong></p>`;
        }else status.textContent='أُلغي الرمز والجلسة المؤقتة للحساب.';
        await statusForPin();
      }catch(e){status.textContent=e.message||'تعذّر تنفيذ الطلب.';}
      finally{controls.forEach(button=>button.disabled=false);role.disabled=false;}
    };
  }
  try{
    const data=await feedback('teacher_status');
    for(const [key,profile] of Object.entries(data||{})){
      const input=root.querySelector('[data-name-role='+key+']');
      if(input)input.value=profile.name||'';
    }
  }catch{}
  void statusForPin();
}

export function mountReusableLeadershipPins(root,rpc){
  if(!root)return;
  root.className='lead-feedback';
  root.innerHTML=`<h4>روابط الإدارة بالرموز الثابتة</h4><p>يمكن استخدام الرابط المخصص ورمزه الرباعي في كل زيارة.</p>
    <label>الحساب <select data-fixed-role>${roleOptions()}</select></label>
    ${buttons('show','عرض الرابط والرمز الثابت')}${buttons('renew','تجديد الرابط والرمز')}
    ${buttons('unlock','فتح المحاولات')}${buttons('revoke','إلغاء الرمز الثابت')}
    <p role="status" data-fixed-status></p><div data-fixed-result></div>`;
  const role=root.querySelector('[data-fixed-role]');
  const status=root.querySelector('[data-fixed-status]');
  const result=root.querySelector('[data-fixed-result]');
  const controls=[...root.querySelectorAll('[data-lead-feedback]')];
  let sequence=0;
  async function refresh(){
    const seq=++sequence;
    const chosen=role.value;
    try{
      const current=await rpc('status',{role:chosen});
      if(!root.isConnected||seq!==sequence||chosen!==role.value)return;
      status.textContent=current.active?(current.locked?'الرمز موقوف بعد خمس محاولات خاطئة. اختاري فتح المحاولات.':'الرمز الثابت مفعّل.'):'الرمز الثابت غير مفعّل لهذا الحساب.';
    }catch{if(seq===sequence)status.textContent='تعذّر تحميل حالة الرمز الثابت.';}
  }
  role.onchange=()=>{result.replaceChildren();void refresh();};
  for(const control of controls){
    control.onclick=async()=>{
      const action=control.dataset.leadFeedback;
      if((action==='renew'||action==='revoke')&&!confirm(action==='renew'?
        'هل تريدين استبدال الرابط المخصص ورمزه الثابت؟':'هل تريدين إيقاف هذا الرابط ورمزه الثابت؟'))return;
      sequence++;role.disabled=true;controls.forEach(b=>b.disabled=true);result.replaceChildren();
      status.textContent='';
      try{
        const value=await rpc(action,{role:role.value});
        if(!root.isConnected)return;
        if(action==='show'||action==='renew'){
          const link=new URL(location.pathname,location.origin);
          link.hash='school-lead-fixed='+value.invite;
          result.innerHTML=`<label>الرابط الخاص بالرمز الثابت <input dir="ltr" readonly value="${esc(link.href)}"></label>
            <p>الرمز الرباعي <strong dir="ltr">${esc(value.pin)}</strong></p>
            ${buttons('copy','نسخ الرابط')}`;
          result.querySelector('button').onclick=async()=>{
            const input=result.querySelector('input');
            try{await navigator.clipboard.writeText(input.value);status.textContent='نُسخ الرابط.';}
            catch{input.select();status.textContent='يمكنكِ نسخ الرابط المحدد.';}
          };
        }
        await refresh();
      }catch(e){status.textContent=e.message||'تعذّر تنفيذ الطلب.';}
      finally{role.disabled=false;controls.forEach(b=>b.disabled=false);}
    };
  }
  void refresh();
}
