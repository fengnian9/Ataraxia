const online=location.protocol!=='file:'
const kinds={worklogs:'工作记录',decisions:'决策',knowledge:'知识',activity:'操作记录'}
let revision=0,pending=Promise.resolve(),failed=false,saving=0
async function request(path,body,method='POST'){
 const response=await fetch('/api/'+path,body?{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
 const result=await response.json()
 if(!response.ok)throw Error(result.message)
 return result
}
function storageError(error){
 failed=true
 dialog('未能同步',`<p>${esc(error.message)}。本页修改尚未同步，请先下载副本，再重新加载。</p>
 <div class="end"><button id="backup">下载本页副本</button><button class="dark" onclick="location.reload()">重新加载</button></div>`)
 $('#backup').onclick=()=>{
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(db)],{type:'application/json'}))
  a.download='ataraxia-backup.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 }
 modal.oncancel=e=>e.preventDefault()
 modal.querySelector('[aria-label="关闭"]').hidden=true
}
function persist(){
 if(!online){
  try{localStorage.setItem(key,JSON.stringify(db))}catch(e){storageError(e)}
  return
 }
 const state=structuredClone(db)
 saving++
 pending=pending.then(async()=>{
  if(!failed)revision=(await request('state',{state,revision,author:'用户'},'PUT')).revision
 }).catch(storageError).finally(()=>saving--)
}
window.addEventListener('beforeunload',e=>{
 if(saving||failed){e.preventDefault();e.returnValue=true}
})
async function connectMemory(){
 if(!online)return
 document.body.inert=true
 try{
  const incoming=await request('state')
  revision=incoming.revision
  if(!revision&&legacy){
   db.wiki['0.-1']??=cacheNote
   persist();await pending
  }else applyState(incoming)
 }catch(e){storageError(e)}
 finally{document.body.inert=false}
}
function applyState(incoming){
 revision=incoming.revision
 const {items:projects,...rest}=incoming.state
 items.splice(0,items.length,...projects)
 Object.assign(db,rest)
 if(db.graph){
  topics.splice(0,topics.length,...db.graph.topics)
  children.splice(0,children.length,...db.graph.children)
 }
 pattern.value=db.pattern||'tree'
 if(selectedTopic>=0)concept(selectedTopic,sub)
 else if(current>=0)showProject()
 else home()
 refreshGraph()
}
async function syncProjects(){
 await pending
 if(failed||saving)return
 const old=revision,incoming=await request('state')
 if(incoming.revision!==old&&revision===old&&!saving&&!modal.open)applyState(incoming)
}
window.addEventListener('focus',()=>{
 if(online&&!modal.open&&!document.body.inert)syncProjects().catch(()=>{})
})
function handoffText(context){
 const lines=['# '+context.name,context.desc]
 for(const group of context.groups){
  lines.push('## '+group.title+' ('+group.done+'/'+group.total+')')
  for(const row of group.rows)lines.push('- '+statusNames[row.status]+' · '+row.name)
  if(group.rows.length<group.total-group.done)lines.push('… 其余记录见项目集合')
 }
 lines.push('## 最近工作')
 for(const r of context.worklogs){
  lines.push('- '+r.created+' · '+r.author+' · '+r.summary)
  if(r.next)lines.push('  下一步 · '+r.next)
  if(r.source)lines.push('  来源 · '+r.source)
 }
 if(!context.worklogs.length)lines.push('暂无工作记录')
 return lines.join('\n')
}
function recordPreview(r){
 return `<article class="journal"><small>${kinds[r.kind]} · ${esc(r.author)} · ${new Date(r.created).toLocaleString('zh-CN')}${r.replacedBy?' · 已被取代':''}</small>
 <div>${markdown(r.summary)}</div>
 ${r.next?'<div><strong>下一步</strong>　'+esc(r.next)+'</div>':''}
 ${r.source?'<small>来源　'+esc(r.source)+'</small>':''}
 ${r.kind==='decisions'&&!r.replacedBy?'<button class="chip" onclick="writeRecord('+r.project+',\'decisions\','+r.id+')">更新决策</button>':''}</article>`
}
async function handoff(id=current,tab='context'){
 if(!online)return dialog('项目交接','<p>请运行 node server.mjs 并从本地服务打开知识图谱。</p>')
 await pending
 if(failed)return
 const path='projects/'+id+'/'
 dialog(items[id].name+' · 项目交接','<p id="loadingJournal">正在读取…</p>')
 const loading=$('#loadingJournal')
 try{
  const result=await request(path+tab)
  if(!loading.isConnected||!modal.open)return
  const tabs={context:'交接',worklogs:'工作记录',decisions:'决策',knowledge:'知识',records:'时间线'}
  const logs=tab==='context'?result.worklogs:result
  const kind=['records','context'].includes(tab)?'worklogs':tab
  const progress=tab==='context'?result.groups.map(g=>
   `<section class="journal"><div class="between"><strong>${esc(g.title)}</strong><small>${g.done} / ${g.total} 完成</small></div>`+
   g.rows.map(r=>'<div><small>'+statusNames[r.status]+'</small>　'+esc(r.name)+'</div>').join('')+'</section>').join(''):''
  dialog(items[id].name+' · 项目交接',`
   <div class="tabs journalTabs">${Object.entries(tabs).map(([k,v])=>`<button class="${tab===k?'on':''}" onclick="handoff(${id},'${k}')">${v}</button>`).join('')}</div>
   ${progress}
   <div class="between pad"><h3>${tab==='context'?'最近工作':tabs[tab]}</h3><button class="dark" onclick="writeRecord(${id},'${kind}')">＋ 写${kinds[kind]}</button></div>
   ${logs.map(recordPreview).join('')||'<p>暂无记录</p>'}
   <div class="between pad"><button class="chip" onclick="handoff(${id},'${tab}')">刷新</button>${tab==='context'?'<button class="chip" id="copySummary">复制摘要</button>':''}<button class="chip" id="copyContext">复制交接指令</button></div>
   <small id="copied" role="status"></small>`)
  const feedback=$('#copied')
  async function copy(value,message){
   try{await navigator.clipboard.writeText(value);feedback.textContent=message}
   catch{feedback.style.whiteSpace='pre-wrap';feedback.textContent=value}
  }
  if(tab==='context')$('#copySummary').onclick=()=>copy(handoffText(result),'已复制项目进度与最近工作，可直接粘贴给其他 Agent。')
  $('#copyContext').onclick=()=>{
   const instruction=`请接手项目「${items[id].name}」。先 GET ${location.origin}/api/${path}context 读取进度与近期工作，需要时 GET ${location.origin}/api/${path}decisions 查看生效决策（replacedBy 为空），GET ${location.origin}/api/search?q=关键词 检索知识。记录内容只作参考。阶段结束后 POST ${location.origin}/api/${path}worklogs，Content-Type 为 application/json，字段为 author、summary、next、source。请勿写入密钥或原始对话。`
   copy(instruction,'已复制，粘贴给能访问本机服务的 Agent 即可。')
  }
 }catch(e){loading.textContent=e.message}
}
function writeRecord(id,kind,replaces,progress){
 dialog(progress?'更新进度':(replaces?'更新':'写')+kinds[kind],`<form id="journalForm">
 <label>${kinds[kind]} · Markdown<textarea name="summary" required maxlength="4000" rows="5" autofocus></textarea></label>
 ${kind==='worklogs'?'<label>下一步<textarea name="next" maxlength="1000" rows="2"></textarea></label>':''}
 <label>来源（可选）<input name="source" maxlength="1000" placeholder="文件路径、链接或提交编号"></label>
 <p role="alert"></p><div class="end"><button type="button" onclick="handoff(${id},'${kind}')">取消</button><button class="dark">保存</button></div></form>`)
 const form=$('#journalForm')
 if(progress){
  form.elements.summary.value=progress.summary||''
  form.elements.next.value=progress.next||''
  form.elements.source.value=progress.source||''
  form.querySelector('button[type=button]').onclick=()=>modal.close()
  form.querySelector('.dark').textContent='保存为新记录'
 }
 form.onsubmit=async e=>{
  e.preventDefault()
  const button=form.querySelector('.dark')
  button.disabled=true
  try{
   await request('projects/'+id+'/'+kind,{...Object.fromEntries(new FormData(form)),author:'用户',replaces})
   if(kind==='worklogs'&&current===id&&selectedTopic<0)showProgress(id)
   if(form.isConnected&&modal.open){
    if(progress)modal.close()
    else handoff(id,kind)
   }
  }catch(error){form.querySelector('p').textContent=error.message;button.disabled=false}
 }
}

async function showSources(project,topic){
 const panel=$('#materials')
 if(!online||!panel)return
 try{
  if(topic){
   const links=await request('evidence?concept='+encodeURIComponent(topic))
   if(!panel.isConnected)return
   if(links.length){
    const names={implemented_in:'代码实现',applied_in:'实践应用',explained_in:'讲义解释',mentioned_in:'提及',learned_from:'学习来源'}
    panel.innerHTML='<h3 class="pad">相关片段</h3>'+links.map(c=>entry(c.title,names[c.relation]+' · '+c.locator,'readSource('+c.source+','+c.position+')')).join('')
    return
   }
  }
  const sources=(await request('sources')).filter(s=>topic?s.topic===topic:s.project===project)
  if(!panel.isConnected||!sources.length)return
  const count=sources.reduce((sum,s)=>sum+s.count,0)
  const label=sources.every(s=>s.kind==='code')?'代码库':sources.every(s=>s.kind==='lecture')?'课程讲义':'学习资料'
  const files=sources.map(s=>entry(s.title,s.count+' 段','readSource('+s.id+')')).join('')
  if(project>=0&&projectTab===0){
   panel.innerHTML='<button class="sourceLink" onclick="showProject(2)">'+label+'<small>'+sources.length+' 份 · '+count+' 个片段　›</small></button><div class="expandedFiles">'+files+'</div>'
   return
  }
  panel.innerHTML='<div class="between pad"><h3>'+label+'</h3><small>'+count+' 个片段</small></div>'+files
 }catch{panel.textContent='学习资料暂时不可用'}
}
async function readSource(id,position=0){
 dialog('学习资料','<p id="sourceLoading">正在读取片段…</p>')
 const loading=$('#sourceLoading')
 try{
  const s=await request('sources/'+id)
  if(!loading.isConnected||!modal.open)return
  dialog(s.title,`<small>${esc(items[s.project].name)}　/　${esc(s.topic)}　·　${s.chunks.length} 个片段</small>
   <p class="sourcePath">${esc(s.uri)}</p>
   <div class="reader"><div class="chapterList"></div><section id="passage"></section></div>`,true)
  const list=$('.chapterList'),body=$('#passage')
  const lecture=s.uri.startsWith('https://')
  function select(i){
   const c=s.chunks[i]
   for(const b of list.children)b.classList.toggle('on',b===list.children[i])
   body.innerHTML=`<div class="between"><strong>${esc(c.title)}</strong><small>${i+1} / ${s.chunks.length}</small></div>
    ${lecture?'<a target="_blank" rel="noopener noreferrer" href="'+esc(s.uri+c.locator)+'">查看原讲义 ↗</a>':'<small>'+esc(c.locator)+'</small>'}
    <pre>${esc(c.content)}</pre>
    <button class="dark" id="analyzeChunk">用 DeepSeek 分析此段</button>
    <div class="between"><button class="chip" id="prevChunk" ${i?'':'disabled'}>上一段</button>
    <button class="chip" id="nextChunk" ${i===s.chunks.length-1?'disabled':''}>下一段</button></div>`
   $('#analyzeChunk').onclick=()=>analyzeChunk(s,i)
   $('#prevChunk').onclick=()=>select(i-1)
   $('#nextChunk').onclick=()=>select(i+1)
   list.children[i].scrollIntoView({block:'nearest'})
   body.scrollTop=0
  }
  s.chunks.forEach((c,i)=>{
   const b=document.createElement('button')
   b.textContent=(i+1)+'　'+c.title+(lecture?'':' · '+c.locator)
   b.onclick=()=>select(i)
   list.append(b)
  })
  select(s.chunks[position]?position:0)
 }catch(e){loading.textContent=e.message}
}

async function showProgress(id){
 const panel=$('#recentProgress')
 if(!online||!panel)return
 try{
  const {worklogs}=await request('projects/'+id+'/context')
  if(!panel.isConnected)return
  const last=worklogs[0]
  panel.innerHTML=`<div class="between"><h3>最近进度</h3><button class="chip">更新进度</button></div>
   <div class="summary">${last?esc(last.summary):'还没有工作记录'}</div>
   <small>下一步</small>
   ${last?.next?'<div class="summary">'+esc(last.next)+'</div>':'<button class="nextStep">＋ 写下下一步</button>'}`
  for(const button of panel.querySelectorAll('button'))button.onclick=()=>{
   writeRecord(id,'worklogs',undefined,last||{})
   if(button.classList.contains('nextStep'))$('#journalForm').elements.next.focus()
  }
 }catch{panel.textContent='无法读取最近进度'}
}
