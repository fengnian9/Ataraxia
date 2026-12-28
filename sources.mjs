import {readFileSync} from 'node:fs'
import {basename,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'

export function sourceSchema(sql){
 sql.exec(`CREATE TABLE IF NOT EXISTS sources(
 id INTEGER PRIMARY KEY,project INTEGER NOT NULL,topic TEXT NOT NULL,title TEXT NOT NULL,
 uri TEXT NOT NULL,digest TEXT NOT NULL,updated TEXT NOT NULL,UNIQUE(project,uri));
 CREATE TABLE IF NOT EXISTS evidence(
 source INTEGER,position INTEGER,concept TEXT,relation TEXT,PRIMARY KEY(source,position,concept,relation));
 CREATE TABLE IF NOT EXISTS chunks(
 source INTEGER NOT NULL,position INTEGER NOT NULL,title TEXT NOT NULL,
 locator TEXT NOT NULL,content TEXT NOT NULL,PRIMARY KEY(source,position))`)
}

// Top-level members of conventionally indented Java files. Ignore braces in strings and comments.
export function javaChunks(raw){
 const lines=raw.replaceAll('\r','').split('\n')
 const code=lines.join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
  s=>s.replace(/[^\n]/g,' ')).split('\n')
 const chunks=[]
 let depth=0,start=-1,name=''
 for(let i=0;i<code.length;i++){
  const line=code[i]
  if(depth===1&&start===-1){
   const decl=line.match(/^\s*(?:public|protected|private|static)\s+[^=;{]*?\b(\w+)\s*\(/)
   if(decl){start=i;name=decl[1]}
  }
  for(const c of line)depth+=c==='{'?1:c==='}'?-1:0
  if(start>=0&&depth===1&&/[};]/.test(line)){
   for(let j=start;j<=i;j+=26){
    const end=Math.min(i,j+25)
    const content=lines.slice(j,end+1).join('\n').trimEnd()
    if(content.trim())chunks.push({title:name+'()',locator:'L'+(j+1)+'–'+(end+1),content})
   }
   start=-1
  }
 }
 return chunks
}

// MyST course notes: keep section anchors, a short reading note and searchable terms.
export function lectureChunks(raw,notes={}){
 const article=raw.split('</article>')[0]
 const headers=[...article.matchAll(/<h[23] id="([^"]+)"[^>]*>.*?class="heading-text">([^<]+)<\/span>.*?<\/h[23]>/gs)]
 return headers.map(([heading,id,title],i)=>{
  const body=article.slice(headers[i].index+heading.length,headers[i+1]?.index)
  const prose=[...body.matchAll(/<p(?:\s[^>]*)?>(.*?)<\/p>/gs)].map(m=>m[1].replace(/<[^>]*>/g,' ')).join(' ')
  const counts=new Map()
  for(const word of prose.toLowerCase().match(/[a-z]{4,}/g)||[]){
   if(!/^(this|that|from|with|will|when|then|what|have|into|which|would|there|than|only|each|these|some|other|also|your|they|does|more|about|where|should|first|must|same|because|using|such|here|many|previous|their|before|after|been|could|able|following|number|html|nbsp)$/.test(word))
    counts.set(word,(counts.get(word)||0)+1)
  }
  const terms=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([term])=>term)
  return {title,locator:'#'+id,content:[notes[id],terms.join(' · ')].filter(Boolean).join('\n')}
 })
}

export function indexSource(sql,{project,topic,file,url,notes,title,relations=[]}){
 const raw=readFileSync(file,'utf8')
 const chunks=url?lectureChunks(raw,notes):javaChunks(raw)
 if(!chunks.length)throw Error('没有提取出片段，请检查格式 '+file)
 const uri=url||resolve(file)
 if(url&&new URL(url).protocol!=='https:')throw Error('讲义链接需使用 HTTPS')
 const digest=createHash('sha256').update(JSON.stringify([raw,topic,title,chunks,relations])).digest('hex')
 const existing=sql.prepare('SELECT id,digest FROM sources WHERE project=? AND uri=?').get(project,uri)
 if(existing?.digest===digest)return 0
 const {id}=sql.prepare(`INSERT INTO sources(project,topic,title,uri,digest,updated) VALUES(?,?,?,?,?,?)
 ON CONFLICT(project,uri) DO UPDATE SET topic=excluded.topic,title=excluded.title,digest=excluded.digest,updated=excluded.updated
 RETURNING id`).get(project,topic,title||basename(file),uri,digest,new Date().toISOString())
 sql.prepare('DELETE FROM chunks WHERE source=?').run(id)
 const add=sql.prepare('INSERT INTO chunks VALUES(?,?,?,?,?)')
 chunks.forEach((c,i)=>add.run(id,i,c.title,c.locator,c.content))
 sql.prepare('DELETE FROM evidence WHERE source=?').run(id)
 const link=sql.prepare('INSERT OR IGNORE INTO evidence VALUES(?,?,?,?)')
 for(const {concept,relation,titles} of relations){
  if(!concept||!['explained_in','implemented_in','applied_in','mentioned_in','learned_from'].includes(relation))
   throw Error('无效的知识关联')
  chunks.forEach((chunk,i)=>{
   if(!titles||titles.includes(chunk.title))link.run(id,i,concept,relation)
  })
 }
 return chunks.length
}

if(import.meta.main){
 const manifest=JSON.parse(readFileSync(process.argv[2],'utf8'))
 const sql=new DatabaseSync(new URL('./data/ataraxia.sqlite',import.meta.url))
 sourceSchema(sql)
 sql.exec('BEGIN IMMEDIATE')
 try{
  const {items}=JSON.parse(sql.prepare('SELECT body FROM workspace WHERE id=1').get().body)
  for(const source of manifest){
   if(!Number.isInteger(source.project)||!items[source.project]||!source.topic)throw Error('请核对项目编号和主题')
   const count=indexSource(sql,source)
   if(count)sql.prepare('INSERT INTO records(project,kind,author,summary,created) VALUES(?,?,?,?,?)')
    .run(source.project,'activity','Ataraxia','索引 '+(source.title||basename(source.file))+' · '+count+' 个片段',new Date().toISOString())
   console.log(basename(source.file),count)
  }
  sql.exec('COMMIT')
 }finally{sql.close()}
}
