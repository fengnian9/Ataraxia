// 连接信息只在此页内存中保留，模型没有自动读取项目的权限。
const connection={base:'',model:'',token:'',text:'',reply:''}
let running
function modelPanel(){
 dialog('模型调用',`<button class="chip" onclick="chooseSource()">DeepSeek · 分析学习资料</button><p>兼容 OpenAI Chat Completions。仅发送下方输入的内容，不会自动上传项目。连接信息刷新后清除。</p>
 <form autocomplete="off">
 <label>接口地址<input required type="url" name="base" placeholder="https://…/v1 或 http://127.0.0.1:11434/v1"></label>
 <label>模型名称<input required name="model" placeholder="填写服务商提供的模型 ID"></label>
 <label>API 密钥（本地模型可留空）<input type="password" name="token" autocomplete="off"></label>
 <label>发送内容<textarea required name="text" placeholder="输入一段想让模型整理的笔记"></textarea></label>
 <div class="between"><button type="button" class="chip" onclick="clearModel()">清除连接信息</button><button class="dark" id="send">发送请求</button></div>
 </form><div role="status" class="preview pad" id="reply"></div>`)
 const form=$('form')
 for(const name of ['base','model','token','text'])form.elements[name].value=connection[name]
 $('#reply').textContent=connection.reply||'等待调用'
 const cancel=()=>running?.abort()
 modal.addEventListener('close',cancel,{once:true})
 form.onsubmit=async e=>{
 e.preventDefault()
 if(running){cancel();return}
 const btn=$('#send'),output=$('#reply')
 Object.assign(connection,Object.fromEntries(new FormData(form)))
 if(location.protocol==='file:'){output.textContent='请通过本机预览服务打开页面后调用模型。';return}
 const controller=new AbortController()
 running=controller;btn.textContent='取消请求';output.textContent='正在等待回复…'
 try{
 const resp=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
 body:JSON.stringify({base:connection.base,model:connection.model,token:connection.token,text:connection.text})})
 connection.reply=(await resp.json()).message
 }catch{connection.reply=controller.signal.aborted?'已取消':'未连接到本地模型网关，请使用 node server.mjs 启动。'}
 finally{running=null;btn.textContent='发送请求';output.textContent=connection.reply}
 }
}
function clearModel(){
 running?.abort()
 for(const name of Object.keys(connection))connection[name]=''
 $('form').reset()
 $('#reply').textContent='已清除'
}

async function chooseSource(){
 dialog('选择学习资料','<p id="sourceChoices">读取中…</p>')
 const panel=$('#sourceChoices')
 try{
  if(!online)throw Error('请从本机服务打开')
  const sources=await request('sources')
  panel.innerHTML=sources.map(s=>entry(s.title,items[s.project].name+' · '+s.count+' 段','readSource('+s.id+')')).join('')||'暂无资料'
 }catch(e){panel.textContent=e.message}
}

function analyzeChunk(s,i){
 const c=s.chunks[i]
 dialog('DeepSeek · 分析片段',`<p>${esc(s.title)}　·　${esc(c.locator)}</p>
 <form id="analysisForm" autocomplete="off">
 <label>待发送正文（可以删改）<textarea name="content" maxlength="12000" required>${esc(c.content)}</textarea></label>
 <p>将上述正文和固定分析指令发送到 api.deepseek.com，使用 deepseek-flash，可能产生费用。请先移除敏感内容。不会附加路径、其他片段或项目记录。</p>
 <label>DeepSeek API Key · 仅本次使用<input type="password" name="secret" autocomplete="off" spellcheck="false" required maxlength="512"></label>
 <div class="end"><button type="button" id="goBack">返回资料</button><button class="dark" id="sendAnalysis">确认发送并分析</button></div>
 </form><section aria-live="polite" id="analysisResult"></section>`,true)
 const form=$('#analysisForm'),result=$('#analysisResult'),send=$('#sendAnalysis')
 const controller=new AbortController()
 const cancel=()=>{controller.abort();form.elements.secret.value=''}
 modal.addEventListener('close',cancel,{once:true})
 $('#goBack').onclick=()=>{cancel();readSource(s.id,i)}
 form.onsubmit=async e=>{
  e.preventDefault()
  if(send.disabled)return
  const text=form.elements.content.value
  if(!text.trim()||text.length>12000){result.textContent='请保留 1 至 12000 字符';return}
  const secret=form.elements.secret.value.trim()
  form.elements.secret.value=''
  if(!/^[!-~]{8,512}$/.test(secret)){result.textContent='请检查密钥格式';return}
  send.disabled=true
  form.elements.content.readOnly=true
  form.elements.secret.disabled=true
  result.textContent='正在分析…'
  try{
   const response=await fetch('/api/analyze',{method:'POST',redirect:'error',signal:controller.signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},body:JSON.stringify({text})})
   const data=await response.json()
   if(!response.ok)throw Error(data.message)
   if(!form.isConnected||!modal.open)return
   result.innerHTML='<h3 class="pad">分析预览 · 未保存</h3><div class="preview">'+esc(data.summary)+'</div>'+
    data.concepts.map(v=>'<article class="journal"><strong>'+esc(v.name)+'</strong><div>'+esc(v.reason)+'</div></article>').join('')+
    '<div class="end"><button class="chip" id="reviewAnalysis">检查并保存为项目知识</button></div>'
   $('#reviewAnalysis').onclick=()=>{
    writeRecord(s.project,'knowledge')
    const fields=$('#journalForm').elements
    fields.summary.value=[data.summary,...data.concepts.map(v=>v.name+' · '+v.reason)].join('\n')
    fields.source.value='DeepSeek · '+s.title+' · '+c.locator
   }
   result.scrollIntoView({block:'nearest'})
  }catch(error){result.textContent=error.name==='AbortError'?'已取消':error.message}
  finally{send.disabled=false;form.elements.secret.disabled=false;form.elements.content.readOnly=false}
 }
}
