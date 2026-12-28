import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {analyze} from './analysis.mjs'

test('DeepSeek 单片段预览、凭据隔离、错误处理',async t=>{
 const key=randomUUID()
 let calls=0,status=200,content=JSON.stringify({summary:'摘要',concepts:[{name:'映射',reason:'按键查找'}]})
 const mock=async(url,opts)=>{
  calls++
  assert.equal(url,'https://api.deepseek.com/chat/completions')
  assert.equal(opts.redirect,'error')
  assert(opts.headers.Authorization==='Bearer '+key)
  assert(!opts.body.includes(key)&&!opts.body.includes('private-path'))
  assert.equal(JSON.parse(opts.body).messages[1].content,'示例正文')
  return Response.json({choices:[{message:{content}}]},{status})
 }
 const server=createServer((req,res)=>analyze(req,res,req.headers.host,mock))
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>server.close())
 const origin='http://127.0.0.1:'+server.address().port
 async function call(expected,headers={},text='示例正文'){
  const r=await fetch(origin+'/api/analyze',{method:'POST',headers:{origin,'sec-fetch-site':'same-origin',
   authorization:'Bearer '+key,'content-type':'application/json',...headers},body:JSON.stringify({text,path:'private-path'})})
  assert.equal(r.status,expected)
  const body=await r.text()
  assert(!body.includes(key))
  return JSON.parse(body)
 }
 await call(403,{origin:'https://example.org'})
 await call(401,{authorization:''})
 await call(400,{},' ')
 assert.equal(calls,0)
 assert.equal((await call(200)).concepts[0].name,'映射')
 status=401
 await call(502)
 status=200
 content='invalid'
 await call(502)
 assert.equal(calls,3)
})
