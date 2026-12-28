const activeGroup=()=>items[current].groups[groupIndex]
function editGroup(i){
 const groups=items[current].groups
 form(i<0?'新建集合':'重命名集合',field('集合名称','title',groups[i]?.title,true),data=>{
 const title=data.get('title').trim()
 if(i<0)i=groups.push({title,rows:[],fields:[]})-1
 else groups[i].title=title
 collection(i)
 })
}
function deleteGroup(){
 const g=activeGroup()
 if(!confirm('删除集合「'+g.title+'」和其中 '+g.rows.length+' 条示例记录？此操作不能撤销。'))return
 items[current].groups.splice(groupIndex,1);save();showProject();modal.close()
}
function addField(){
 const g=activeGroup()
 form('添加字段',field('名称','title','',true)+'<label>类型</label><select name="type"><option value="text">文本</option><option value="number">数字</option><option value="date">日期</option></select>',data=>{
 const title=data.get('title').trim()
 if(['名称','状态',...g.fields.map(f=>f.title)].some(x=>x.toLowerCase()===title.toLowerCase()))return alert('已有同名字段')
 g.fields.push({title,type:data.get('type')});collection()
 })
}
function statusSelect(k,id){
 return `<select name="status" aria-label="记录状态" ${id==null?'':`onchange="changeStatus(${id},this.selectedIndex)"`}>${statusNames.map((v,i)=>`<option value="${i}" ${k===i?'selected':''}>${v}</option>`).join('')}</select>`
}
function changeStatus(id,status){
 activeGroup().rows[id].status=status;save();showProject();collection()
}
function collection(i=groupIndex){
 groupIndex=i
 const g=activeGroup()
 const tools=`<div class="between"><div class="tabs">
 <button class="${board?'':'on'}" onclick="board=false;collection()">表格</button>
 <button class="${board?'on':''}" onclick="board=true;collection()">看板</button>
 <button onclick="editGroup(groupIndex)">重命名</button><button onclick="deleteGroup()">删除集合</button></div>
 <div class="row"><button class="chip" onclick="addField()">＋ 添加字段</button><button class="dark" onclick="editRow(-1)">＋ 新建记录</button></div></div>`
 const table=`<table><thead><tr><th>名称</th><th>状态</th>${g.fields.map(f=>'<th>'+esc(f.title)+'</th>').join('')}</tr></thead><tbody>${g.rows.map((r,j)=>`<tr onclick="editRow(${j})"><td><button>${esc(r.name)}</button></td><td><i class="dot" style="background:${colors[r.status]}"></i>${statusNames[r.status]}</td>${g.fields.map((_,k)=>'<td>'+esc(r.values[k]||'—')+'</td>').join('')}</tr>`).join('')}</tbody></table>`
 const lanes=`<div class="board">${statusNames.map((s,k)=>`<div class="lane"><h3><i class="dot" style="background:${colors[k]}"></i>${s}</h3>${g.rows.map((r,id)=>r.status===k?`<div class="card"><button onclick="editRow(${id})">${esc(r.name)}</button>${statusSelect(k,id)}</div>`:'').join('')}</div>`).join('')}</div>`
 dialog(items[current].name+' / '+g.title,tools+'<div class="scroll">'+(board?lanes:table)+(g.rows.length?'':'<p class="pad">集合里还没有记录，点击「新建记录」开始。</p>')+'</div>',true)
}
function preview(){
 const panel=$('.preview')
 panel.hidden=!panel.hidden
 panel.innerHTML=markdown($('textarea').value)
}
function markdown(value){
 return esc(value).replace(/^#{1,3} (.+)$/gm,'<h3>$1</h3>').replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/\x60(.+?)\x60/g,'<code>$1</code>')
}
function editRow(i,fromPanel=false){
 const g=activeGroup(),r=g.rows[i]||{name:'',notes:'',status:0,values:[]}
 let evidence
 const props=g.fields.map((f,k)=>`<label>${esc(f.title)}<input name="f${k}" type="${f.type}" step="any" value="${esc(r.values[k]??'')}"></label>`).join('')
 form(i<0?'新建记录':'编辑记录',`<button type="button" class="chip" onclick="collection()">← 返回集合</button>`+field('名称','name',r.name,true)+'<label>状态</label>'+statusSelect(r.status)+props+
 `<div class="between"><label>正文 · Markdown</label><button type="button" class="chip" onclick="preview()">切换简易预览</button></div><textarea name="notes" oninput="$('.preview').hidden=true">${esc(r.notes)}</textarea><div class="preview" hidden></div><div id="rowSources"></div>`,data=>{
 const row={...r,name:data.get('name').trim(),notes:data.get('notes'),status:Number(data.get('status')),values:g.fields.map((_,k)=>data.get('f'+k))}
 if(evidence?.dataset.ready)row.sources=data.getAll('sources').map(Number)
 if(i<0)g.rows.push(row)
 else g.rows[i]=row
 if(fromPanel)modal.close()
 else collection()
 })
 evidence=$('#rowSources')
 if(online)request('sources').then(list=>{
  if(!evidence.isConnected)return
  const files=list.filter(s=>s.project===current)
  if(!files.length)return
  evidence.dataset.ready='yes'
  evidence.innerHTML='<details class="parentPicker" open><summary>关联资料</summary>'+files.map(s=>
   `<label><input type="checkbox" name="sources" value="${s.id}" ${r.sources?.includes(s.id)?'checked':''}> ${esc(s.title)}</label>`).join('')+'</details>'
 }).catch(()=>{evidence.textContent='资料暂时不可用，保留原关联'})
}
