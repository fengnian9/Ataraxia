import {DatabaseSync} from 'node:sqlite'
import {mkdirSync} from 'node:fs'
import {sourceSchema} from './sources.mjs'
import data from './prototype/data.js'

export function openMemory(){
 const folder=new URL('./data/',import.meta.url)
 mkdirSync(folder,{recursive:true})
 return createMemory(new DatabaseSync(new URL('ataraxia.sqlite',folder)))
}

function check(ok,message='请求格式错误',status=400){
 if(!ok)throw Object.assign(new Error(message),{status})
}
function text(value,max=4000){
 check(typeof value==='string'&&value.trim()&&value.length<=max,'请填写有效文本，最多 '+max+' 字符')
 return value.trim()
}
function validate(state,old){
 const level=v=>[0,1,2].includes(v)
 const dict=v=>v&&typeof v==='object'&&!Array.isArray(v)
 check(dict(state)&&Array.isArray(state.items)&&state.items.length>=old.items.length)
 check(JSON.stringify(state.graph)===JSON.stringify(old.graph),'图谱结构已变化，请刷新')
 check(Array.isArray(state.levels)&&state.levels.length===(old.graph||data).topics.length&&state.levels.every(level))
 check(dict(state.wiki)&&Object.values(state.wiki).every(x=>typeof x==='string'))
 check(dict(state.sublevels)&&Object.values(state.sublevels).every(level))
 for(const [id,p] of state.items.entries()){
  const parents=p?.parents??[]
  check(Array.isArray(parents)&&new Set(parents).size===parents.length&&parents.every(n=>Number.isInteger(n)&&state.items[n]&&!state.items[n].demo),'无效的上级项目')
  check(p?.status===undefined||level(p.status),'无效项目状态')
  check(!parents.some(n=>data.hasAncestor(state.items,n,id)),'项目不能循环嵌套')
  check(p&&typeof p.desc==='string'&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Array.isArray(p.groups))
  text(p.name,64)
  for(const g of p.groups){
   check(g&&Array.isArray(g.fields)&&Array.isArray(g.rows))
   text(g.title,64)
   for(const f of g.fields){
    check(f&&['text','number','date'].includes(f.type))
    text(f.title,64)
   }
   for(const r of g.rows){
    check(r&&level(r.status)&&typeof r.notes==='string'&&Array.isArray(r.values))
    text(r.name,64)
   }
  }
 }
}

export function createMemory(sql){
 sourceSchema(sql)
 sql.exec(`CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY,revision INTEGER,body TEXT);
 CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY,project INTEGER,kind TEXT,author TEXT,
 summary TEXT,next TEXT,source TEXT,replaces INTEGER UNIQUE,created TEXT);
 CREATE INDEX IF NOT EXISTS timeline ON records(project,id)`)
 sql.prepare('INSERT OR IGNORE INTO workspace VALUES(1,0,?)').run(JSON.stringify(data.initialData()))
 const add=sql.prepare('INSERT INTO records(project,kind,author,summary,next,source,replaces,created) VALUES(?,?,?,?,?,?,?,?)')
 const list=sql.prepare(`SELECT r.*,s.id AS replacedBy FROM records r LEFT JOIN records s ON s.replaces=r.id
 WHERE r.project=? AND (?='' OR r.kind=?) ORDER BY r.id DESC LIMIT ?`)
 function route(method,url,b){
  const path=url.pathname
  const {body,revision}=sql.prepare('SELECT body,revision FROM workspace WHERE id=1').get()
  const state=JSON.parse(body),items=state.items
  const {topics,children}=state.graph||data
  const get=method==='GET',post=method==='POST'
  const author=b.author===undefined?'Agent':text(b.author,80)
  const record=(id,kind,summary,next='',source='',replaces=null)=>
   add.run(id,kind,author,summary,next,source,replaces,new Date().toISOString()).lastInsertRowid
  function save(updated){
   check(b.revision===revision,'项目已被其他客户端修改，请刷新后重试',409)
   validate(updated,state)
   const owners=new Map(sql.prepare('SELECT id,project FROM sources').all().map(s=>[s.id,s.project]))
   updated.items.forEach((p,i)=>{
    for(const g of p.groups)for(const r of g.rows){
     if(r.sources!==undefined)check(Array.isArray(r.sources)&&r.sources.every(id=>owners.get(id)===i),'资料必须属于当前项目')
    }
   })
   const json=JSON.stringify(updated)
   check(Buffer.byteLength(json)<8000000,'工作区超过 8 MB',413)
   sql.prepare('UPDATE workspace SET revision=revision+1,body=? WHERE id=1').run(json)
   return {revision:revision+1}
  }
  if(path==='/api/state'){
   if(get)return {revision,state}
   if(method==='PUT'){
    const result=save(b.state)
    b.state.items.forEach((p,i)=>{
     const prev=items[i]
     if(!prev)return record(i,'activity','创建项目 · '+p.name)
     if(JSON.stringify(p.parents)!==JSON.stringify(prev.parents))record(i,'activity','更新上级项目')
     if(p.status!==prev.status)record(i,'activity','更新项目状态')
     if(p.name!==prev.name||p.desc!==prev.desc)record(i,'activity','编辑项目 · '+p.name)
     if(p.groups.length<prev.groups.length){
      record(i,'activity','删除集合 · '+prev.groups.filter(g=>!p.groups.some(x=>x.title===g.title)).map(g=>g.title).join('、'))
      return
     }
     p.groups.forEach((g,j)=>{
      const before=prev.groups[j]
      if(!before)return record(i,'activity','新建集合 · '+g.title)
      if(g.title!==before.title)record(i,'activity',before.title+' → '+g.title)
      if(g.fields.length>before.fields.length)record(i,'activity',g.title+' · 添加字段 '+g.fields.at(-1).title)
      g.rows.forEach((r,k)=>{
       const old=before.rows[k]
       if(JSON.stringify(old)===JSON.stringify(r))return
       const status=!old||old.status!==r.status?' → '+['未开始','进行中','已完成'][r.status]:''
       record(i,'activity',g.title+' · '+(old?'更新':'新建')+r.name+status)
      })
     })
    })
    topics.forEach(([name,,,,,ids],i)=>{
     for(const k of [-1,...children[i].keys()]){
      const key=i+'.'+k
      const changed=k<0?state.levels[i]!==b.state.levels[i]:state.sublevels[key]!==b.state.sublevels[key]
      if(changed||state.wiki[key]!==b.state.wiki[key])
       for(const id of ids)record(id,'activity',(changed?'修正学习状态 · ':'更新笔记 · ')+(k<0?name:children[i][k]))
     }
    })
    return result
   }
  }
  if(path==='/api/projects'){
   if(get)return {revision,projects:items.map(({name,desc,parents=[],status},id)=>({id,name,desc,parents,status}))}
   if(post){
    const name=text(b.name,64)
    check(!items.some(p=>p.name===name),'项目已存在',409)
    const id=items.push(data.createProject(items,name,b.desc?text(b.desc,64):''))-1
    items[id].parents=b.parents??[]
    items[id].status=b.status??0
    record(id,'activity','创建项目')
    return {...save(state),id}
   }
  }
  if(get&&path==='/api/search'){
   const q=text(url.searchParams.get('q'),200).toLowerCase(),hits=[]
   function hit(type,title,content,extra){
    const str=title+' '+content,at=str.toLowerCase().indexOf(q)
    if(at>=0&&hits.length<50)hits.push({type,title,excerpt:str.slice(Math.max(0,at-60),at+180),...extra})
   }
   topics.forEach(([name,,,,,projects],i)=>{
    for(const k of [-1,...children[i].keys()]){
     const key=i+'.'+k
     hit('wiki',k<0?name:children[i][k],state.wiki[key]||'',{projects,key,level:k<0?state.levels[i]:state.sublevels[key]??0})
    }
   })
   items.forEach((p,project)=>{
    hit('project',p.name,p.desc,{project})
    p.groups.forEach((g,group)=>g.rows.forEach((r,row)=>hit('row',r.name,r.notes,{project,group,row})))
   })
   const records=sql.prepare(`SELECT r.*,s.id AS replacedBy FROM records r LEFT JOIN records s ON s.replaces=r.id
    WHERE r.kind!='activity' AND instr(lower(r.summary||' '||r.next||' '||r.source),?)>0 ORDER BY r.id DESC LIMIT 50`).all(q)
   const chunks=sql.prepare(`SELECT s.id AS source,s.project,s.title AS file,s.topic,c.position,c.title,c.locator,
    substr(c.content,1,220) AS excerpt FROM chunks c JOIN sources s ON s.id=c.source
    WHERE instr(lower(s.title||' '||s.topic||' '||c.title||' '||c.content),?)>0
    ORDER BY instr(lower(c.title),?)>0 DESC,s.id,c.position LIMIT 50`).all(q,q)
   return {hits,records,chunks}
  }
  if(get&&path==='/api/evidence'){
   const concept=text(url.searchParams.get('concept'),128)
   return sql.prepare(`SELECT e.*,s.project,s.title AS file,c.title,c.locator FROM evidence e
    JOIN sources s ON e.source=s.id JOIN chunks c ON c.source=e.source AND c.position=e.position
    WHERE e.concept=? ORDER BY e.source,e.position`).all(concept)
  }
  if(get&&path==='/api/sources'){
   return sql.prepare(`SELECT s.id,s.project,s.title,s.uri,s.topic,s.updated,CASE WHEN s.uri LIKE 'https://%' THEN 'lecture' ELSE 'code' END AS kind,count(*) AS count
    FROM sources s JOIN chunks c ON s.id=c.source GROUP BY s.id ORDER BY s.project,s.title`).all()
  }
  const sourcePath=path.match(/^\/api\/sources\/(\d+)$/)
  if(get&&sourcePath){
   const source=sql.prepare('SELECT * FROM sources WHERE id=?').get(Number(sourcePath[1]))
   check(source,'来源不存在',404)
   return {...source,chunks:sql.prepare('SELECT * FROM chunks WHERE source=? ORDER BY position').all(source.id)}
  }
  const match=path.match(/^\/api\/projects\/(\d+)\/(context|settings|records|worklogs|decisions|knowledge|tasks)$/)
  check(match,'路径不存在',404)
  const id=Number(match[1]),kind=match[2],p=items[id]
  check(p,'项目不存在',404)
  if(post&&kind==='settings'){
   if(b.parents!==undefined)p.parents=b.parents
   if(b.status!==undefined)p.status=b.status
   record(id,'activity','更新项目归属或状态')
   return save(state)
  }
  if(get&&kind==='context'){
   const children=items.flatMap((child,i)=>child.parents?.includes(id)?[{id:i,name:child.name,status:child.status}]:[])
   return {id,revision,name:p.name,desc:p.desc,status:p.status,parents:p.parents||[],children,groups:p.groups.map((g,group)=>({
    group,title:g.title,total:g.rows.length,done:g.rows.filter(r=>r.status===2).length,
    rows:g.rows.map(({name,status,sources},row)=>({row,name,status,sources})).filter(r=>r.status!==2).slice(0,10)
   })),worklogs:list.all(id,'worklogs','worklogs',3)}
  }
  if(kind==='tasks'&&post){
   const g=Number.isInteger(b.group)&&p.groups[b.group]
   check(g&&[0,1,2].includes(b.status),'请指定集合编号和状态')
   const row=b.row??g.rows.length
   if(b.row===undefined)g.rows.push({name:text(b.name,64),status:b.status,notes:b.notes?text(b.notes):'',values:[]})
   else{
    check(Number.isInteger(row)&&g.rows[row],'记录不存在')
    g.rows[row].status=b.status
   }
   record(id,'activity',g.title+' · '+g.rows[row].name+' → '+['未开始','进行中','已完成'][b.status])
   return {...save(state),row}
  }
  if(['records','worklogs','decisions','knowledge'].includes(kind)){
   const filter=kind==='records'?'':kind
   if(get)return list.all(id,filter,filter,100)
   if(post&&filter){
    if(b.replaces!=null){
     check(kind==='decisions'&&Number.isInteger(b.replaces))
     check(sql.prepare('SELECT id FROM records WHERE id=? AND project=? AND kind=? AND NOT EXISTS(SELECT 1 FROM records WHERE replaces=?)').get(b.replaces,id,kind,b.replaces),'原决策不存在或已被取代',409)
    }
    return {id:record(id,kind,text(b.summary),b.next?text(b.next,1000):'',b.source?text(b.source,1000):'',b.replaces)}
   }
  }
  check(false,'不支持此操作',405)
 }
 return async(req,res,host)=>{
  res.setHeader('Content-Type','application/json; charset=utf-8')
  try{
   check(!req.headers.origin||req.headers.origin==='http://'+host,'不允许跨站访问',403)
   check(!req.headers['sec-fetch-site']||['same-origin','none'].includes(req.headers['sec-fetch-site']),'不允许跨站访问',403)
   let b={}
   if(req.method!=='GET'){
    check(req.headers['content-type']?.split(';')[0]==='application/json','需要 JSON',415)
    const chunks=[]
    let size=0
    for await(const chunk of req){
     check((size+=chunk.length)<=8500000,'请求太大',413)
     chunks.push(chunk)
    }
    try{b=JSON.parse(Buffer.concat(chunks))}catch{check(false)}
    check(b&&typeof b==='object'&&!Array.isArray(b))
   }
   sql.exec('BEGIN IMMEDIATE')
   try{
    const result=route(req.method,new URL(req.url,'http://'+host),b)
    sql.exec('COMMIT')
    res.end(JSON.stringify(result))
   }catch(e){sql.exec('ROLLBACK');throw e}
  }catch(e){
   res.statusCode=e.status||500
   res.end(JSON.stringify({message:e.status?e.message:'本地存储失败'}))
  }
 }
}
