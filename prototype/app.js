const $=s=>document.querySelector(s)
const icons={
 graph:'M6 7l11 4M6 17l11-4M3 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M3 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0M16 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
 grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 layers:'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
 search:'M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0M15 15l6 6',
 plus:'M12 5v14M5 12h14',minus:'M5 12h14',close:'M6 6l12 12M6 18L18 6',
 focus:'M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 pause:'M9 5v14M15 5v14',play:'M6 4l13 8-13 8z',back:'M20 12H4m7-7-7 7 7 7'
}
const icon=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${icons[k]}"/></svg>`
document.querySelectorAll('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon)))
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const colors=['#8d929f','#386dc9','#00896d']
const states=['待评估','学习中','已掌握'],statusNames=['未开始','进行中','已完成']
const palette=['#d64637','#2260ad','#008779','#8650b0','#d3891c']
const key='orbit.local.demo.v1'
let db
try{db=JSON.parse(localStorage.getItem(key))}catch{}
const legacy=db
db??=initialData()
const items=db.items,modal=$('dialog'),side=$('aside')
let current=-1,groupIndex=2,board=false
function save(){
 refreshGraph()
 persist()
}
function dialog(title,body,wide=false){
 modal.className=wide?'wide':''
 modal.innerHTML=`<div class="between"><h2>${esc(title)}</h2><button aria-label="关闭" onclick="modal.close()">${icon('close')}</button></div>${body}`
 if(!modal.open)modal.showModal()
}
function entry(title,info,action){
 return `<button class="entry" onclick="${action}"><strong>${esc(title)}</strong><small>${esc(info)}　›</small></button>`
}
function home(){
 side.classList.remove("workspace","expanded")
 selectedTopic=-1
 modal.close();side.hidden=true;current=-1
 $('#heading').innerHTML=`<p>${items.filter(p=>!p.demo).length} 个项目　/　${topics.length} 个主题</p>`
 resetCamera()
}
function showGlobalBack(){
 $('#heading').innerHTML=`<button class="float" onclick="home()">${icon('back')}返回全局</button>`
}
function openProject(i){
 selectedTopic=-1
 modal.close();current=i;groupIndex=Math.min(2,items[i].groups.length-1);board=false
 showGlobalBack()
 showProject(0);resetCamera()
}
let projectTab=0
function showProject(tab=projectTab){
 if(current<0||selectedTopic>=0)return
 projectTab=tab
 const p=items[current]
 side.hidden=false
 side.classList.add('workspace')
 side.innerHTML=`<div class="projectHead">
  <div class="between"><h2>${esc(p.name)}</h2><div class="row">
   <button class="chip" onclick="newProject(current)">编辑项目</button>
   <button class="expand" onclick="toggleProject()"></button>
   <button aria-label="关闭项目" onclick="home()">${icon('close')}</button></div></div>
  <p>${esc(p.desc)} ${p.status!=null?' · '+statusNames[p.status]:''}</p>
  ${(p.parents||[]).map(id=>`<button class="moreGroups" onclick="openProject(${id})">← ${esc(items[id].name)}</button>`).join(' ')}
  <div class="projectTabs">${['概览','集合','资料','概念'].map((label,i)=>
   `<button aria-pressed="${tab===i}" onclick="showProject(${i})">${label}</button>`).join('')}
   <button onclick="handoff()">交接 ↗</button></div></div>
  <div class="projectBody"></div>`
 updateExpandButton()
 const body=side.querySelector('.projectBody')
 if(tab===0){
  const links=topics.map((t,i)=>t[5].includes(current)?`<button class="chip" onclick="concept(${i})"><i class="dot" style="background:${colors[db.levels[i]]}"></i>${esc(t[0])}</button>`:'').join('')
  const populated=p.groups.map((g,k)=>g.rows.length?k:-1).filter(k=>k>=0)
  const first=p.groups.findIndex(g=>g.title==='任务')
  if(first>=0&&!populated.includes(first))populated.push(first)
  populated.sort((a,b)=>Number(b===first)-Number(a===first))
  body.innerHTML=`<div class="overview"><div>
    ${online?'<section id="recentProgress" class="progressNote"><small>读取进度…</small></section>':''}
    <div id="materials"></div></div>
    <div><div class="between"><h3>子项目</h3><button class="chip" onclick="newProject(-1,current)">＋ 新建子项目</button></div>
    ${items.map((child,id)=>child.parents?.includes(current)?entry(child.name,statusNames[child.status]||'打开','openProject('+id+')'):'').join('')}
    ${populated.map(k=>groupPanel(k,true)).join('')||'<p>从一个集合开始记录工作。</p>'}
    <button class="moreGroups" onclick="showProject(1)">全部集合 · ${p.groups.length}　→</button>
    ${links?'<section class="quickConcepts"><h3>关联概念</h3>'+links+'</section>':''}</div></div>`
  showProgress(current)
  showSources(current)
 }else if(tab===1){
  body.innerHTML='<div class="between"><h3>项目集合</h3><button class="chip" onclick="editGroup(-1)">＋ 新建集合</button></div>'+
    p.groups.map((_,k)=>groupPanel(k,false)).join('')
 }else if(tab===2){
  body.innerHTML='<div id="materials"><p>暂无已索引资料</p></div>'
  showSources(current)
 }else body.innerHTML=topicList(current)
}
function toggleProject(){
 side.classList.toggle('expanded')
 updateExpandButton()
}
function updateExpandButton(){
 const expanded=side.classList.contains('expanded'),btn=side.querySelector('.expand')
 btn.title=expanded?'收起面板':'展开面板'
 btn.setAttribute('aria-label',btn.title)
 btn.setAttribute('aria-expanded',expanded)
 btn.innerHTML=icon('focus')
}
function groupPanel(k,compact){
 const g=items[current].groups[k],total=g.rows.length,done=g.rows.filter(r=>r.status===2).length
 const order=g.rows.map((_,i)=>i)
 if(compact)order.sort((a,b)=>Number(g.rows[a].status===2)-Number(g.rows[b].status===2))
 const visible=compact?order.slice(0,5):order
 return `<section class="groupPanel"><div class="between">
  <button class="groupTitle" onclick="collection(${k})"><strong>${esc(g.title)}</strong><small>${done} / ${total}　›</small></button>
  <button class="chip" onclick="projectRow(${k},-1)">＋ 新增</button></div>
  ${total?`<progress aria-label="${esc(g.title)}完成数" value="${done}" max="${total}"></progress>`:''}
  ${visible.map(i=>{
   const r=g.rows[i]
   const sources=(r.sources||[]).map(id=>`<button class="chip" onclick="readSource(${id})">查看资料 #${id}</button>`).join('')
   return `<div class="projectRow"><button onclick="projectRow(${k},${i})" title="编辑记录">${esc(r.name)}</button>
   <select aria-label="${esc(r.name)}的状态" data-status="${r.status}" onchange="setRowStatus(${k},${i},this.selectedIndex)">
   ${statusNames.map((v,j)=>`<option ${r.status===j?'selected':''}>${v}</option>`).join('')}</select></div>${sources}`
  }).join('')}
  ${total>visible.length?`<button class="moreGroups" onclick="collection(${k})">查看全部 ${total} 条</button>`:''}
 </section>`
}
function projectRow(k,i){
 groupIndex=k
 editRow(i,true)
}
function setRowStatus(k,i,status){
 const body=side.querySelector('.projectBody'),top=body.scrollTop
 items[current].groups[k].rows[i].status=status
 save()
 showProject()
 side.querySelector('.projectBody').scrollTop=top
}
function topicList(id=-1){
 return topics.map((t,i)=>id<0||t[5].includes(id)?entry(t[0],states[db.levels[i]],'concept('+i+')'):'').join('')||'<p>暂未关联概念</p>'
}
// The second level and its examples share a project-independent knowledge page.
db.wiki??={}
db.sublevels??={}
let selectedTopic=-1,sub=-1
const pageId=()=>selectedTopic+'.'+sub
const childLevel=(i,k)=>db.sublevels[i+'.'+k]??0
const pageLevel=()=>sub<0?db.levels[selectedTopic]:childLevel(selectedTopic,sub)
const pageName=()=>sub<0?topics[selectedTopic][0]:children[selectedTopic][sub]
function concept(i,k=-1){
 side.classList.remove("workspace","expanded")
 const changed=i!==selectedTopic
 selectedTopic=i;sub=k;modal.close()
 showGlobalBack()
 const t=topics[i],level=pageLevel()
 const note=db.wiki[pageId()]??(i===0&&k<0?cacheNote:'')
 const details=sub<0&&children[i].length?'<h3 class="pad">细分概念</h3>'+children[i].map((v,j)=>entry(v,states[childLevel(i,j)],'concept('+i+','+j+')')).join(''):''
 side.hidden=false
 const parent=sub>=0?t[0]:items[current]?.name
 const back=parent?`<button class="chip" onclick="backTopic()">${icon('back')}${esc(parent)}</button>`:'<span></span>'
 side.innerHTML=`<div class="between">${back}<button aria-label="关闭概念" onclick="closeTopic()">${icon('close')}</button></div>
 <div class="between pad"><div class="row"><h2>${esc(pageName())}</h2><small><i class="dot" style="background:${colors[level]}"></i>${states[level]}</small></div><button class="chip" onclick="correctLevel()">修正状态</button></div>
 <div class="between"><h3>个人 Wiki</h3><button class="chip" onclick="editWiki()">${note?'编辑':'写笔记'}</button></div>
 <div class="preview pad">${note?markdown(note):'<p>还没有笔记</p>'}</div>
 <div id="materials"></div>${details}<h3 class="pad">${sub<0?'相关项目':'上级概念关联的项目'}</h3>`+
 t[5].map(j=>entry(items[j].name,items[j].desc,'openProject('+j+')')).join('')
 showSources(-1,pageName())
 side.scrollTop=0
 if(changed)resetCamera()
 else redraw()
}
function closeTopic(){current<0?home():openProject(current)}
function backTopic(){sub<0?closeTopic():concept(selectedTopic)}
function correctLevel(){
 const old=pageLevel()
 dialog('修正「'+pageName()+'」',`<p>当前为「${states[old]}」。确认后，此概念在所有项目中都会更新。</p>
 <label>新状态 <select id="level">${states.map((s,k)=>`<option ${k===old?'selected':''}>${s}</option>`).join('')}</select></label>
 <div class="end"><button onclick="modal.close()">取消</button><button class="dark" id="confirmLevel" disabled>确认修正</button></div>`)
 const pick=$('#level'),confirmButton=$('#confirmLevel')
 pick.onchange=()=>confirmButton.disabled=pick.selectedIndex===old
 confirmButton.onclick=()=>{
  if(sub<0)db.levels[selectedTopic]=pick.selectedIndex
  else db.sublevels[pageId()]=pick.selectedIndex
  save();concept(selectedTopic,sub)
 }
}
function editWiki(){
 dialog(pageName()+' · 个人 Wiki','<label>Markdown<textarea id="wikiText" rows="10"></textarea></label><div class="end"><button onclick="modal.close()">取消</button><button class="dark" id="saveWiki">保存笔记</button></div>')
 const area=$('#wikiText')
 area.value=db.wiki[pageId()]??(selectedTopic===0&&sub<0?cacheNote:'')
 $('#saveWiki').onclick=()=>{db.wiki[pageId()]=area.value;save();concept(selectedTopic,sub)}
 area.focus()
}
function projects(){dialog('全部项目',items.map((p,i)=>entry(p.name,p.demo?'示例 · '+p.desc:p.desc,'openProject('+i+')')).join(''))}
function memories(){dialog('个人记忆','<h3>项目交接</h3>'+items.map((p,i)=>p.demo?'':entry(p.name,'工作记录与决策','handoff('+i+')')).join('')+'<h3 class="pad">概念掌握情况</h3>'+topicList())}
function searchAll(){
 dialog('搜索','<input id="query" placeholder="项目、概念或记录" autofocus><div id="results"></div>')
 const input=$('#query')
 let timer
 input.oninput=()=>{
 clearTimeout(timer)
 const match=v=>v.toLowerCase().includes(input.value.toLowerCase().trim())
 const result=[]
 items.forEach((p,i)=>{
 if(match(p.name+p.desc))result.push(entry(p.name,'项目','openProject('+i+')'))
 p.groups.forEach((g,j)=>g.rows.forEach((r,k)=>{
 if(input.value&&match(r.name+r.notes))result.push(entry(r.name,p.name+' / '+g.title,`openProject(${i});groupIndex=${j};editRow(${k})`))
 }))
 })
 topics.forEach((t,i)=>{if(match(t[0]+(db.wiki[i+".-1"]||"")))result.push(entry(t[0],'概念','concept('+i+')'))})
 children.forEach((list,i)=>list.forEach((name,j)=>{if(input.value&&match(name+(db.wiki[i+"."+j]||"")))result.push(entry(name,topics[i][0],'concept('+i+','+j+')'))}))
 $('#results').innerHTML=result.join('')||'<p class="pad">没有匹配结果</p>'
 const query=input.value.trim()
 if(online&&query)timer=setTimeout(async()=>{
  try{
   const {records,chunks}=await request('search?q='+encodeURIComponent(query))
   if(!input.isConnected||input.value.trim()!==query||(!records.length&&!chunks.length))return
   if(!result.length)$('#results').innerHTML=''
   $('#results').insertAdjacentHTML('beforeend',records.map(recordPreview).join('')+chunks.map(c=>entry(c.title,c.file+' · '+c.locator,'readSource('+c.source+','+c.position+')')).join(''))
  }catch{if(input.isConnected)$('#results').insertAdjacentHTML('beforeend','<p>暂时无法搜索工作记录</p>')}
 },180)
 }
 input.oninput();input.focus()
}
function form(title,body,submit){
 dialog(title,`<form>${body}<div class="end"><button class="dark">保存</button></div></form>`)
 $('form').onsubmit=e=>{
 e.preventDefault()
 const input=$('form input')
 if(!input.value.trim()){input.focus();return}
 submit(new FormData(e.target));save();showProject()
 }
}
const field=(text,name,v='',req=false)=>`<label>${text}<input name="${name}" value="${esc(v)}" ${req?'required':''} maxlength="64"></label>`
function newProject(i=-1,parent=-1){
 const p=items[i]
 const options=items.map((item,id)=>item.demo||hasAncestor(items,id,i)?'':
  `<label><input type="checkbox" name="parents" value="${id}" ${(p?.parents||[parent]).includes(id)?'checked':''}> ${esc(item.name)}</label>`).join('')
 const settings=`<label>项目状态<select name="status">${['未设置',...statusNames].map((v,k)=>`<option value="${k-1}" ${k-1===(p?.status??-1)?'selected':''}>${v}</option>`).join('')}</select></label>
 <details class="parentPicker" ${parent>=0?'open':''}><summary>上级项目（可多选）</summary>${options}</details>`
 form(p?'编辑项目':'新建项目',field('项目名称','name',p?.name,true)+field('简介','desc',p?.desc)+settings+(p?'':'<label>项目模板</label><select name="template"><option>默认 · 目标、里程碑、任务</option><option>空白</option></select>'),data=>{
 const name=data.get('name').trim(),desc=data.get('desc')
 if(p)Object.assign(p,{name,desc})
 else{
 const obj=createProject(items,name,desc)
 if(data.get('template')==='空白')obj.groups=[]
 i=items.push(obj)-1
 }
 items[i].parents=data.getAll('parents').map(Number)
 if(Number(data.get('status'))<0)delete items[i].status
 else items[i].status=Number(data.get('status'))
 openProject(i)
 })
}
function help(){dialog('探索知识图谱','<p>拖动节点牵引相邻节点，松开后回弹。拖动空白处平移，滚轮或双指捏合缩放。点击项目进入局部网络，点击概念查看共享项目并修正学习状态。</p><p class="pad">按 / 搜索，Esc 关闭窗口或返回全局。底部可复位视图、暂停呼吸和转场。</p><p>通过本地服务访问时，数据保存在本机 SQLite 中。模型调用只发送你在模型窗口提交的文本。</p>')}
document.addEventListener('keydown',e=>{
 if(modal.open)return
 if(e.key==='/'){e.preventDefault();searchAll()}
 if(e.key==='Escape'&&side.classList.contains('expanded'))return toggleProject()
 if(e.key==='Escape')selectedTopic>=0?backTopic():home()
})
$('#legend').innerHTML=states.map((s,k)=>`<span><i class="dot state-${k}" style="color:${colors[k]}"></i>${s}</span>`).reverse().join('')
