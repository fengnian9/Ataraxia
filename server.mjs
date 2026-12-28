import {analyze} from './analysis.mjs'
import {openMemory} from './memory.mjs'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'

const memoryApi=openMemory()
const port=8732
const host='127.0.0.1:'+port
const files=new Set(['index.html','data.js','memory.js','app.js','style.css','collections.js','model.js','graph.js'])
const mime={html:'text/html',css:'text/css',js:'text/javascript'}

createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Frame-Options','DENY')
  function reply(status,message){
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
    res.end(JSON.stringify({message}))
  }
  if(req.headers.host!==host)return reply(403,'请使用本机地址访问')
  const file=req.url==='/'?'index.html':req.url.slice(1)
  if(req.method==='GET'&&files.has(file)){
    try{
      const data=await readFile(new URL('./prototype/'+file,import.meta.url))
      res.writeHead(200,{'Content-Type':mime[file.split('.').pop()]+'; charset=utf-8'})
      return res.end(data)
    }catch{return reply(404,'文件不存在')}
  }
  if(req.url==='/api/analyze')return analyze(req,res,host)
  if(req.url.startsWith('/api/')&&req.url!=='/api/chat'){
    return memoryApi(req,res,host)
  }
  if(req.url!=='/api/chat'||req.method!=='POST')return reply(404,'路径不存在')
  if(req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return reply(403,'只允许原型页面发起请求')
  let endpoint,data
  try{
    const chunks=[]
    let size=0
    for await(const chunk of req){
      if((size+=chunk.length)>512000)return reply(413,'文本太长，请分段发送')
      chunks.push(chunk)
    }
    data=JSON.parse(Buffer.concat(chunks))
    endpoint=new URL(data.base)
    const local=['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)
    if(endpoint.protocol!=='https:'&&!(local&&endpoint.protocol==='http:'))return reply(400,'仅支持 HTTPS 或本机 HTTP')
    if(endpoint.search||endpoint.hash||endpoint.username||endpoint.password)return reply(400,'地址不应包含参数或凭据')
    if(!data.text.trim()||!data.model.trim())return reply(400,'请填写模型与发送内容')
    endpoint.pathname=endpoint.pathname.replace(/\/+$/,'')
    if(!endpoint.pathname.endsWith('/chat/completions'))endpoint.pathname=endpoint.pathname.replace(/\/$/,'')+'/chat/completions'
  }catch{return reply(400,'请检查地址与请求格式')}
  const controller=new AbortController()
  res.on('close',()=>controller.abort())
  try{
    const headers={'Content-Type':'application/json'}
    if(data.token?.trim())headers.Authorization='Bearer '+data.token.trim()
    const response=await fetch(endpoint,{method:'POST',headers,redirect:'error',
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(90000)]),
      body:JSON.stringify({model:data.model.trim(),messages:[{role:'user',content:data.text}],stream:false})})
    if(!response.ok)return reply(502,'模型服务返回 HTTP '+response.status+'，请核对接口地址、模型和密钥。')
    const text=(await response.json()).choices?.[0]?.message?.content
    if(typeof text!=='string')return reply(502,'未收到兼容的文本回复')
    reply(200,text)
  }catch(e){
    if(!res.destroyed)reply(502,e.name==='TimeoutError'?'模型响应超时':'模型服务连接失败或响应格式无效')
  }
}).listen(port,'127.0.0.1',()=>console.log('Ataraxia http://'+host))
