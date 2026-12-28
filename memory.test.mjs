import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {indexSource,lectureChunks,javaChunks} from './sources.mjs'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createMemory} from './memory.mjs'

test('本机项目交接、并发保护与重启恢复',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'ataraxia-'))
 const file=join(dir,'test.sqlite')
 let db=new DatabaseSync(file),api=createMemory(db)
 const server=createServer((req,res)=>api(req,res,req.headers.host))
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>{server.close();db.close();rmSync(dir,{recursive:true})})
 async function call(path,body,status=200,headers={}){
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
   method:body?path==='state'?'PUT':'POST':'GET',body:JSON.stringify(body),
   headers:{'Content-Type':'application/json',...headers}})
  const result=await res.json()
  assert.equal(res.status,status,JSON.stringify(result).slice(0,150))
  return result
 }
 await call('state',undefined,403,{Origin:'https://example.org'})
 const source={project:0,topic:'示例',file:join(dir,'Sample.java')}
 writeFileSync(source.file,'class Sample {\n public void demo() { /* } */ String s="{"; }\n}')
 assert.equal(indexSource(db,source),1)
 assert.equal(indexSource(db,source),0)
 const [match]=(await call('search?q=DEMO')).chunks
 assert.equal(match.locator,'L2–2')
 assert.equal((await call('sources/'+match.source)).chunks[0].title,'demo()')
 writeFileSync(source.file,'class Sample {\n public void updated() {}\n}')
 assert.equal(indexSource(db,source),1)
 assert.equal((await call('search?q=demo')).chunks.length,0)
 assert.equal((await call('sources'))[0].count,1)
 await call('sources/999',undefined,404)
 const snapshot=await call('state')
 snapshot.state.wiki['0.-1']='缓存行'
 snapshot.state.items[0].groups[2].rows[0].status=2
 const init=await call('state',snapshot)
 assert.equal((await call('search?q=缓存行')).hits[0].projects.length,2)
 assert.match((await call('projects/0/records')).map(r=>r.summary).join(),/已完成/)
 const {id,revision}=await call('projects',{name:'测试项目',revision:init.revision})
 const path='projects/'+id+'/'
 const task={revision,group:2,name:'验证服务',status:1}
 const added=await call(path+'tasks',task)
 await call(path+'tasks',task,409)
 await call('state',snapshot,409)
 await call(path+'tasks',{...added,group:2,status:2})
 await call(path+'worklogs',{summary:'   '},400)
 await call(path+'worklogs',{author:'Agent A',summary:'测试通过',next:'交接',source:'git'})
 const first=await call(path+'decisions',{summary:'旧决定'})
 const change={summary:'新决定',replaces:first.id}
 await call(path+'decisions',change)
 await call(path+'decisions',change,409)
 await call(path+'knowledge',{summary:'一致性',source:'教材'})
 db.close()
 db=new DatabaseSync(file)
 api=createMemory(db)
 const context=await call(path+'context')
 assert.equal(context.groups[2].done,1)
 assert.equal(context.worklogs[0].next,'交接')
 assert.equal(context.worklogs[0].author,'Agent A')
 assert(!JSON.stringify(context).includes('新决定'))
 const decisions=await call(path+'decisions')
 assert.equal(decisions[1].replacedBy,decisions[0].id)
 assert.equal((await call('search?q=一致性')).records[0].project,id)
 assert.equal((await call(path+'records')).length,7)
 const child=await call('projects',{name:'子项目',revision:context.revision,parents:[id,0],status:2})
 assert.equal((await call(path+'context')).children[0].status,2)
 await call(path+'settings',{revision:child.revision,parents:[child.id]},400)
 await call('projects/'+child.id+'/settings',{revision:child.revision,parents:[child.id]},400)
 const changed=await call('projects/'+child.id+'/settings',{revision:child.revision,parents:[]})
 assert.equal(changed.revision,child.revision+1)
 assert.deepEqual((await call(path+'context')).children,[])
})

test('Java 长方法分段与 MyST 标题锚点',()=>{
 const chunks=javaChunks('class Test {\n public void sample() {\n'+'  run();\n'.repeat(30)+' }\n}')
 assert.deepEqual(chunks.map(c=>c.locator),['L2–27','L28–33'])
 const article='<h2 id="block"><span class="heading-text">Block</span></h2><p>Mapping a block</p></article>'
 assert.deepEqual(lectureChunks(article,{block:'映射'})[0],{title:'Block',locator:'#block',content:'映射\nmapping · block'})
})
