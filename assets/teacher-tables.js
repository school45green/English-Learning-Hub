const html=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const collation=new Intl.Collator('ar',{numeric:true,sensitivity:'base'});
export const byStudentName=(a,b)=>collation.compare(a??'',b??'');
export const groupLabel=name=>String(name??'').replace(/\s*[—–-]\s*[0-9٠-٩۰-۹]{4}\s*$/u,'').trim();
const simplify=value=>String(value??'').toLocaleLowerCase('ar').normalize('NFKD')
  .replace(/\p{M}|ـ/gu,'').replace(/[إأآٱ]/gu,'ا').replace(/ى/gu,'ي').replace(/\s+/gu,' ').trim();
export const matchesStudent=(name,query)=>simplify(name).includes(simplify(query));
export const sortGroups=items=>[...items].sort((a,b)=>byStudentName(groupLabel(a.name),groupLabel(b.name)));
const tones=new Map([
  ['لم تبدأ','waiting'],['قيد الحل','working'],['بدأت','working'],['قيد التنفيذ','working'],
  ['تم التسليم','done'],['سُلّم','done'],['مكتملة','done'],['رُوجع','done'],['بانتظار المراجعة','working']
]);
export function tableMarkup(headers,rows){
  const sticky=headers[0]==='الطالبة';
  const longText=headers.map(v=>/السؤال|ملحوظة|التعليمات|العمل|توزيع الخيارات/u.test(v));
  return `<div class="secure-table" ${sticky?'data-name-column tabindex="0" role="region" aria-label="جدول الطالبات؛ يمكن تمريره أفقيًا"':''}>
    <table><thead><tr>${headers.map((v,i)=>`<th scope="col" ${longText[i]?'data-wrap':''}>${html(v)}</th>`).join('')}</tr></thead>
    <tbody>${rows.length?rows.map(row=>`<tr>${row.map((v,i)=>{
      const tone=/الحالة|التسليم/u.test(headers[i])?tones.get(v):null;
      return `<td ${longText[i]?'data-wrap':''}>${tone?`<span class="table-status" data-table-status="${tone}">${html(v)}</span>`:html(v)}</td>`;
    }).join('')}</tr>`).join(''):`<tr><td colspan="${headers.length}">لا توجد بيانات</td></tr>`}</tbody></table></div>`;
}
export function groupOptions(groups,selected=''){
  return '<option value="">جميع الشعب</option>'+sortGroups(groups).map(g=>
    `<option value="${html(g.id)}"${String(g.id)===String(selected)?' selected':''}>${html(groupLabel(g.name))}</option>`).join('');
}
export function mountGroupTable(root,{groups,headers,entries,selected='',search=false,sort=false}){
  root.innerHTML=`<div class="table-filters"><label>الشعبة <select data-row-group>${groupOptions(groups,selected)}</select></label>
    ${search?'<label>بحث باسم الطالبة <input type="search" data-row-search></label>':''}</div><div data-row-output></div>`;
  const group=root.querySelector('[data-row-group]');
  const input=root.querySelector('[data-row-search]');
  const output=root.querySelector('[data-row-output]');
  function render(){
    const rows=entries.filter(entry=>(!group.value||entry.groups.includes(group.value))&&(!input||matchesStudent(entry.name,input.value)));
    if(sort)rows.sort((a,b)=>byStudentName(a.name,b.name));
    output.innerHTML=tableMarkup(headers,rows.map(entry=>entry.cells));
  }
  group.onchange=render;
  if(input)input.oninput=render;
  render();
}
