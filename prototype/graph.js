// 平面画布只允许平移和等比缩放。
const canvas=$('canvas'),ctx=canvas.getContext('2d')
let width,height,unit,hover=null,hits=[],frame
const camera={x:0,y:0,zoom:1}
function redraw(){
 if(!frame)frame=requestAnimationFrame(now=>{frame=null;render(now)})
}
function resize(){
 width=innerWidth;height=innerHeight
 const dpr=Math.min(devicePixelRatio,2)
 canvas.width=width*dpr;canvas.height=height*dpr
 canvas.style.width=width+'px';canvas.style.height=height+'px'
 ctx.setTransform(dpr,0,0,dpr,0,0)
 unit=Math.min(width/1140,(height-125)/671)
 if(width<600)unit=width/1060
 redraw()
}
window.addEventListener('resize',resize);resize()
function zoomBy(mult,x=width/2,y=height/2){
 const old=camera.zoom
 camera.zoom=Math.max(.45,Math.min(3.5,old*mult))
 const ratio=camera.zoom/old
 camera.x+=(x-width/2-camera.x)*(1-ratio)
 camera.y+=(y-height/2-camera.y)*(1-ratio)
 redraw()
}
const tau=Math.PI*2
function circle(x,y,r){ctx.beginPath();ctx.arc(x,y,r,0,tau)}
// Each strand follows the same logical edge. Taper the bundle at both ends.
function thread(a,b,heat){
 const [cx,cy]=curve(a,b)
 const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1
 const tint=ctx.createLinearGradient(a.x,a.y,b.x,b.y)
 tint.addColorStop(0,a.color);tint.addColorStop(1,b.color)
 const alpha=ctx.globalAlpha
 ctx.strokeStyle=tint
 const count=a.major?4:1
 for(let i=-count;i<=count;i++){
  const spread=i*(a.major?3.6:1.8)*Math.min(1.6,b.scale)*(1+heat*.36)
  ctx.globalAlpha=alpha*(i===0 ? .52+heat*.35:.23+heat*.1)
  ctx.lineWidth=i===0 ? .9+heat:.58
  ctx.beginPath();ctx.moveTo(a.x,a.y)
  ctx.quadraticCurveTo(cx+spread*dy/len,cy-spread*dx/len,b.x,b.y)
  ctx.stroke()
 }
 ctx.globalAlpha=alpha
}

const pattern=$('#pattern')
pattern.value=db.pattern||'tree'
pattern.onchange=()=>{db.pattern=pattern.value;ornaments.clear();save()}
// The ornament is artwork only. All selectable nodes come from the knowledge model.
function grove(pen,id,color){
 let seed=(id+1)*1709
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 function branch(x,y,a,len,depth){
  const endX=x+len*Math.cos(a),endY=y+len*Math.sin(a)
  pen.beginPath();pen.moveTo(x,y)
  pen.quadraticCurveTo(x+len*.6*Math.cos(a+.18),y+len*.6*Math.sin(a+.18),endX,endY)
  pen.lineWidth=.42+depth*.22
  pen.strokeStyle=color+(depth?'b8':'90');pen.stroke()
  if(depth===0){
   pen.beginPath();pen.arc(endX,endY,.42+rand()*.86,0,tau)
   pen.fillStyle=color;pen.fill()
   return
  }
  for(const sign of [-1,1]){
   branch(endX,endY,a+sign*(.28+rand()*.55),len*(.5+rand()*.28),depth-1)
  }
 }
 if(pattern.value==='dust'){
  for(let j=0;j<750;j++){
   const a=rand()*tau,r=31+Math.pow(rand(),2)*(29+11*Math.cos(4*a+id))
   pen.beginPath();pen.arc(Math.cos(a)*r,Math.sin(a)*r,.3+rand()*1.05,0,tau)
   pen.fillStyle=color+(j%3?'90':'e8');pen.fill()
  }
 }else{
  const arms=14+id%5
  for(let i=0;i<arms;i++){
   const a=(i+rand()*.45)*tau/arms
   branch(Math.cos(a)*32,Math.sin(a)*32,a+rand()*.6-.3,8+rand()*8,3)
  }
 }
}
const ornaments=new Map()
function ornament(id,color){
 const key=id%palette.length
 if(ornaments.has(id))return ornaments.get(id)
 const tile=document.createElement('canvas')
 tile.width=tile.height=640
 const pen=tile.getContext('2d')
 pen.translate(320,320);pen.scale(4,4)
 if(pattern.value!=='weave'){
  grove(pen,id,color)
  ornaments.set(id,tile)
  return tile
 }
 const petals=[12,8,15,7,10][key]
 const twist=[.20,.52,-.16,-.56,.35][key]
 for(let i=0;i<40;i++){
  const f=i/39
  pen.beginPath()
  const steps=key===1?6:key===4?4:480
  for(let j=0;j<=steps;j++){
   const t=j*tau/steps
   const phase=t*petals+f*tau
   let radius=49+9*Math.cos(phase)+4*Math.sin(phase+twist*6)+6*Math.sin(f*tau)
   let a=t+twist*Math.sin(phase)/petals
   if(steps<480){
    radius=54+10*Math.cos(f*tau)
    a=t+f*tau/steps
   }else if(key===3){
    radius=50+14*Math.sin(2*t+f*tau)
    a=t+.12*Math.cos(t*3+f*tau)
   }
   pen.lineTo(radius*Math.cos(a),radius*Math.sin(a))
  }
  pen.closePath()
  pen.strokeStyle=i%4===0?color+'bc':color+'65'
  pen.lineWidth=i%4===0 ? .68:.42
  pen.stroke()
 }
 for(let j=0;j<petals*5;j++){
  const a=j*tau/(petals*5)
  const r=66+4*Math.cos(a*petals)
  pen.fillStyle=j%5===0?color:color+'8a'
  pen.beginPath();pen.arc(r*Math.cos(a),r*Math.sin(a),j%5===0?1.15:.58,0,tau);pen.fill()
 }
 ornaments.set(id,tile)
 return tile
}
function ring(r,color,width=1,from=0,to=tau){
 ctx.beginPath();ctx.arc(0,0,r,from,to)
 ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()
}
function disc(r,color){
 circle(0,0,r);ctx.fillStyle=color;ctx.fill()
}
const paper='#fffdf7'
function projectSeal(n,pulse){
 const {r,color,heat}=n
 if(pattern.value==='ink'){
  disc(r,paper);ring(r,color,1.6+heat);ring(r+4,color+'60',.8)
  return
 }
 const size=r*(1.86+.026*pulse+.1*heat)
 const wash=ctx.createRadialGradient(0,0,r*.6,0,0,size)
 wash.addColorStop(0,color+'33');wash.addColorStop(1,color+'00')
 disc(size,wash)
 ctx.drawImage(ornament(n.id,color),-size,-size,size*2,size*2)
 disc(r*.95,paper)
 ring(r*.94,color,1.4+heat)
 if(pattern.value!=='weave')return
 ring(r*.84,color+'84',.7)
 // The center mark counts linked concepts, independent of the learning state.
 const count=topics.filter(t=>t[5].includes(n.id)).length
 if(r>26){
  ctx.fillStyle=color
  for(let i=0;i<count;i++){
   circle((i-(count-1)/2)*r*.13,r*.42,r*.035);ctx.fill()
  }
  ctx.beginPath()
  ctx.moveTo(-r*.2,-r*.42);ctx.lineTo(r*.2,-r*.42)
  ctx.strokeStyle=color;ctx.lineWidth=.8;ctx.stroke()
  ctx.save();ctx.translate(0,-r*.42);ctx.rotate(Math.PI/4)
  ctx.fillRect(-r*.065,-r*.065,r*.13,r*.13);ctx.restore()
 }
}
function bead(n){
 const {x,y,r,color,heat}=n
 const pulse=still?0:Math.sin(clock*1.3+n.phase)
 ctx.save();ctx.translate(x,y)
 if(n.major)projectSeal(n,pulse)
 else if(n.text){
  const state=n.parent==null?db.levels[n.id]:childLevel(n.parent,n.k)
  disc(r*1.08,paper)
  ring(r,color,1.5)
  if(state===2){
   disc(r*.71,color)
   ring(r*.44,paper+'bb',.85)
   disc(r*.14,paper)
  }else if(state===1){
   ring(r*.68,color,r*.37,-Math.PI*.5,Math.PI*.82)
   disc(r*.28,color)
  }else{
   ctx.setLineDash([1.4,2.2]);ring(r*.64,color,1);ctx.setLineDash([])
   disc(r*.16,color)
  }
  if(n.parent==null&&topics[n.id][5].length>1)ring(r+3.4+1.1*pulse,color+'9c',.85)
 }else{
  disc(r,paper)
  const state=childLevel(n.parent,n.k)
  ring(r,color,1.2)
  if(state===2)disc(r*.7,color)
  if(state===1)ring(r*.6,color,r*.48,-Math.PI*.5,Math.PI*.82)
  if(state===0)disc(r*.22,color)
 }
 if(n.parent===selectedTopic&&sub===n.k)ring(r+5,'#242b36',1.4)
 if(heat>.04)ring(r*(n.major?1.68:1.16)+heat*6,color+'78',heat)
 ctx.restore()
}
// Choose a side from resting positions. Breathing and hover only move the text.
function placeLabels(graph,scale){
 if(graph.labelScale===scale)return
 graph.labelScale=scale
 const used=graph.nodes.map(n=>{
  const size=n.r*scale*(n.major?3.1:2)
  return {x:n.anchorX*scale,y:n.anchorY*scale,w:size,h:size,node:n}
 })
 for(const n of graph.nodes){
  if(!n.text||n.major)continue
  const {w,h}=measureLabel(n,scale)
  const x=n.anchorX*scale,offset=n.r*scale+h*.65
  const fits=(side,gap)=>!used.some(b=>b.node!==n&&
   Math.abs(b.x-x)<(b.w+w)/2+gap&&Math.abs(b.y-n.anchorY*scale-side*offset)<(b.h+h)/2+gap)
  n.side=[1,-1].find(s=>fits(s,5*scale))??[1,-1].find(s=>fits(s,0))??0
  if(n.side)used.push({x,y:n.anchorY*scale+n.side*offset,w,h})
 }
}
const labelFamily=getComputedStyle(canvas).fontFamily
function measureLabel(n,scale){
 let size=Math.min(n.major?21:16,Math.max(n.major?14:11,(n.major?17:13)*Math.sqrt(scale)))
 let text=n.text
 ctx.font=`${n.major?600:400} ${size}px ${labelFamily}`
 let width=ctx.measureText(text).width
 if(n.major){
  // Canvas fillText's maxWidth condenses glyphs. Fit the font uniformly instead.
  const limit=Math.max(24,n.r*1.65)
  if(width>limit){
   size=Math.max(10,size*limit/width)
   ctx.font=`600 ${size}px ${labelFamily}`
   width=ctx.measureText(text).width
   if(width>limit+1){
    const chars=Array.from(text)
    do{
     chars.pop()
     text=chars.join('')+'…'
     width=ctx.measureText(text).width
    }while(chars.length&&width>limit)
   }
  }
 }
 return {text,w:width+16,h:size+10}
}
function label(n){
 if(!n.major&&!n.side&&hover!==n.key)return
 const {text,w,h}=measureLabel(n,n.scale)
 const x=n.x,y=n.major?n.y:n.y+(n.side||1)*(n.r+h*.65)
 ctx.textAlign='center';ctx.textBaseline='middle'
 if(!n.major&&hover===n.key){
 ctx.fillStyle=hover===n.key?'#232826':'#fffffff0';ctx.strokeStyle='#2731221c'
 ctx.shadowColor='#34352e1c';ctx.shadowBlur=8;ctx.shadowOffsetY=3
 ctx.beginPath();ctx.roundRect(x-w/2,y-h/2,w,h,9);ctx.fill();ctx.shadowBlur=0;ctx.shadowOffsetY=0;ctx.stroke()
 }else if(!n.major){
 ctx.strokeStyle='#faf9f5e8';ctx.lineWidth=4;ctx.strokeText(n.text,x,y);ctx.lineWidth=1
 }
 ctx.fillStyle=!n.major&&hover===n.key?'#fff':'#222937'
 ctx.fillText(text,x,y)
 n.rect={x,y,w,h}
}
// Use the same quadratic curve for rendering and clearance tests.
function curve(a,b){
 return [(a.x+b.x)/2+(a.y-b.y)*.09,(a.y+b.y)/2+(b.x-a.x)*.085]
}
function clearance(n,a,b,repel=false){
 const dx=b.x-a.x,dy=b.y-a.y
 let t=Math.max(0,Math.min(1,((n.x-a.x)*dx+(n.y-a.y)*dy)/(dx*dx+dy*dy||1)))
 const bend=2*t*(1-t)
 const x=n.x-a.x-dx*t+dy*.09*bend,y=n.y-a.y-dy*t-dx*.085*bend
 const d=Math.hypot(x,y),gap=d-n.r
 if(repel&&gap<19){
  const push=(19-gap)*145/(d||1)
  n.fx+=x*push;n.fy+=y*push
 }
 return gap
}

// Choose each satellite's angle once. Reserve a slot for the label under the parent.
function branches(nodes,edges){
 for(const parent of nodes.filter(n=>!n.major)){
  const hub=edges.find(e=>e[1]===parent)[0]
  const base=Math.atan2(parent.y-hub.y,parent.x-hub.x)
  for(let k=0;k<children[parent.id].length;k++){
   const r=5
   let best=-Infinity,leaf
   for(let j=0;j<40;j++){
    const a=base+j*tau/40+.08*Math.cos(parent.id*4+k)
    const length=(49+((parent.id*3+k)*17)%27+7*Math.sin(a*3+parent.id))
    const dx=Math.cos(a)*length,dy=Math.sin(a)*length
    const v={x:parent.x+dx,y:parent.y+dy,r}
    // Reserve room for the parent caption, including short diagonal branches.
    const labelHalf=Math.max(28,parent.text.length*7+10)
    if(Math.abs(dx)<labelHalf+10&&Math.abs(dy-parent.r-16)<26)continue
    let gap=36
    for(const other of nodes){
     if(other===parent)continue
     const x=v.x-other.x,y=v.y-other.y
     gap=Math.min(gap,Math.hypot(x,y)-other.r-r)
     if(!other.major&&other.text)gap=Math.min(gap,Math.hypot(Math.max(0,Math.abs(x)-28),Math.max(0,Math.abs(y-other.r-15)-11))-r)
     if(Math.abs(x)<125&&Math.abs(y)<125)gap=Math.min(gap,clearance(other,parent,v))
    }
    for(const [from,to] of edges)gap=Math.min(gap,clearance(v,from,to))
    const score=gap+4*Math.cos(a-base)-(dy>0&&Math.abs(dx)<dy*1.4?65:0)
                 -Math.max(0,Math.abs(v.y)-311,Math.abs(v.x)-530)
    if(score>best){
     best=score
     leaf={...v,key:'l'+parent.id+'.'+k,parent:parent.id,k,color:colors[childLevel(parent.id,k)],text:'',alpha:.92}
    }
   }
   nodes.push(leaf)
   edges.push([parent,leaf])
  }
 }
}
function layout(){
 // Always generate the same map, then crop around the selected node.
 let nodes=[],edges=[]
 const hubs=items.map((p,i)=>{
  if(p.demo&&i!==current)return null
  const count=topics.filter(t=>t[5].includes(i)).length+p.groups.reduce((s,g)=>s+g.rows.length,0)
  const n={key:'p'+i,id:i,x:p.x,y:p.y,major:true,text:p.short||p.name,
    color:p.color||palette[i%5],r:22+Math.log1p(count)*6+(i===0?8:0)}
  if(p.parents?.length)n.r=24
  nodes.push(n)
  return n
 })
 for(const [id,p] of items.entries()){
  for(const parent of p.parents||[])if(hubs[parent]&&hubs[id])edges.push([hubs[parent],hubs[id]])
 }
 const concepts=topics.map((t,i)=>{
  const n={key:'t'+i,id:i,x:t[1],y:t[2],color:colors[db.levels[i]],text:t[0],r:t[5].length>1?13:10}
  nodes.push(n)
  for(const id of t[5])if(hubs[id])edges.push([hubs[id],n])
  return n
 })
 branches(nodes,edges)
 const detail=selectedTopic>=0
 const center=detail?concepts[selectedTopic]:hubs[current]
 if(!center){
  const roots=new Set(hubs.filter((h,i)=>h&&!items[i].parents?.length))
  for(const [a,b] of edges)if(roots.has(a)&&!b.major)roots.add(b)
  nodes=nodes.filter(n=>n.major||roots.has(n))
  const visible=new Set(nodes)
  edges=edges.filter(([a,b])=>visible.has(a)&&visible.has(b))
 }
 if(center){
  const keep=new Set([center])
  for(const [a,b] of edges){
   if(a===center)keep.add(b)
   if(detail&&b===center)keep.add(a)
   if(!detail&&b.parent!=null&&keep.has(a))keep.add(b)
  }
  nodes=nodes.filter(n=>keep.has(n))
  edges=edges.filter(([a,b])=>keep.has(a)&&keep.has(b))
  // Magnify along the original rays. Limit distant neighbours to the visible area.
  const {x,y}=center
  const fit=n=>Math.min(265/Math.abs(n.x-x),225/Math.abs(n.y-y))
  // A project and all its satellites share one scale so every edge keeps its angle.
  const zoom=detail?2.45:Math.min(1.32,...nodes.map(fit))
  for(const n of nodes){
   const dx=n.x-x,dy=n.y-y
   const factor=detail?Math.min(zoom,fit(n)):zoom
   n.x=dx*factor;n.y=dy*factor
   if(n===center)n.r=detail?24:Math.max(46,n.r*1.32)
   else if(n.parent!=null&&detail){
    n.text=children[n.parent][n.k];n.r=12
   }else if(!n.major)n.r*=1.32
  }
 }
 for(const [index,n] of nodes.entries()){
  Object.assign(n,{anchorX:n.x,anchorY:n.y,vx:0,vy:0,phase:index*2.4,heat:0})
 }
 return {nodes,edges,center,depth:detail?3:center?items[current].parents?.length?2:1:0}
}

// Damped springs transfer a drag through connected nodes. Weak anchors keep the map legible.
function simulate({nodes,edges},dt,time,drag,still){
 for(const n of nodes){
  const amp=still?0:n.major?1.3:n.text?3.4:5
  const speed=time*.82+n.phase
  n.fx=(n.anchorX+amp*Math.cos(speed)-n.x)*38
  n.fy=(n.anchorY+amp*Math.sin(speed*1.22)-n.y)*38
 }
 for(const [a,b] of edges){
  const k=b.text?11:21
  const x=((b.x-b.anchorX)-(a.x-a.anchorX))*k
  const y=((b.y-b.anchorY)-(a.y-a.anchorY))*k
  a.fx+=x;a.fy+=y;b.fx-=x;b.fy-=y
  // Keep small satellites away from the moving project-to-concept curves.
  if(b.text&&b.parent==null){
   const left=Math.min(a.x,b.x)-42,right=Math.max(a.x,b.x)+42
   const top=Math.min(a.y,b.y)-42,bottom=Math.max(a.y,b.y)+42
   for(const n of nodes){
    if(!n.text&&n.x>left&&n.x<right&&n.y>top&&n.y<bottom)clearance(n,a,b,true)
   }
  }
 }
 for(let i=0;i<nodes.length;i++){
  const a=nodes[i]
  for(let j=0;j<i;j++){
   const b=nodes[j],x=a.x-b.x,y=a.y-b.y
   const limit=a.r+b.r+22
   if(Math.abs(x)>limit||Math.abs(y)>limit)continue
   const d=Math.hypot(x,y)||.01
   if(d>=limit)continue
   const force=(limit-d)*185/d
   a.fx+=x*force;a.fy+=y*force;b.fx-=x*force;b.fy-=y*force
  }
 }
 for(const n of nodes){
  if(n===drag){n.vx=n.vy=0;continue}
  const damping=Math.exp(-9.6*dt)
  n.vx=(n.vx+n.fx*dt)*damping;n.vy=(n.vy+n.fy*dt)*damping
  n.x+=n.vx*dt;n.y+=n.vy*dt
 }
}
let scene,previous,focusId,drag=null,down=null,distance=0,dragging=false
const points=new Map(),tip=$('#tip'),motion=$('#motion')
const reduce=matchMedia('(prefers-reduced-motion: reduce)')
let still=reduce.matches,last=0,clock=0,started=0,settle=0
function setMotion(value){
 still=value
 motion.innerHTML=icon(still?'play':'pause')
 motion.title=still?'开启呼吸动效':'暂停呼吸动效'
 document.body.classList.toggle('still',still)
 settle=performance.now()+950
 redraw()
}
motion.onclick=()=>setMotion(!still)
reduce.onchange=()=>setMotion(reduce.matches)
const viewId=()=>selectedTopic>=0?items.length+selectedTopic:current
function refreshGraph(){
 scene=layout();focusId=viewId();redraw()
}
const savedViews=new Map()
function resetCamera(){
 const change=scene&&viewId()!==focusId
 previous=change&&!still?{...scene,camera:{...camera},focus:focusId>=0}:null
 started=performance.now()
 const target=viewId()
 if(change&&scene.depth<3)savedViews.set(focusId,{...camera})
 const returning=change&&(target===-1||(scene.depth===3&&target===current||items[focusId]?.parents?.includes(target)))
 Object.assign(camera,returning&&savedViews.get(target)||{x:0,y:0,zoom:1})
 if(target===-1)savedViews.clear()
 drag=null;clearTip();refreshGraph()
}
function screen(n,focus,cam){
 const scale=unit*cam.zoom
 const dx=focus&&width>880?Math.min(width*.23,226):0
 const dy=focus&&width<=880?height*.16:0
 return {...n,scale,x:width/2+cam.x+n.x*scale-dx*cam.zoom,
  y:height/2+cam.y+n.y*scale-dy*cam.zoom,r:n.r*scale,alpha:n.alpha??1}
}
function render(now){
 const dt=Math.min(.033,(now-last)/1000)
 last=now
 if(!still)clock+=dt
 placeLabels(scene,unit*camera.zoom)
 simulate(scene,dt,clock,drag,still)
 const t=previous&&!still?Math.min(1,(now-started)/570):1
 const ease=t*t*t*(10+t*(-15+6*t))
 if(t===1)previous=null
 const nodes=[],edges=[],byKey=new Map()
 if(previous){
  for(const n of previous.nodes){
   const v=screen(n,previous.focus,previous.camera)
   v.alpha*=Math.max(0,1-t*2.6)
   byKey.set(n.key,v)
  }
 }
 // Move the surrounding map with the focal node while it fades in or out.
 let project
 if(previous&&scene.depth!==previous.depth){
  const entering=scene.depth>previous.depth
  const key=(entering?scene:previous).center.key
  const from=byKey.get(key),target=scene.nodes.find(n=>n.key===key)
  if(from&&target){
   const to=screen(target,!!scene.center,camera)
   const ratio=to.r/from.r
   project=(v,reverse)=>{
    const a=reverse?to:from,b=reverse?from:to,k=reverse?1/ratio:ratio
    return {x:b.x+(v.x-a.x)*k,y:b.y+(v.y-a.y)*k,r:v.r*k}
   }
   for(const v of byKey.values()){
    if(scene.nodes.some(n=>n.key===v.key))continue
    const end=project(v,false)
    for(const prop of ['x','y','r'])v[prop]+=(end[prop]-v[prop])*ease
   }
  }
 }
 const hot=drag?.key??hover
 const neighbors=new Set([hot])
 for(const [a,b] of scene.edges){
  if(a.key===hot)neighbors.add(b.key)
  if(b.key===hot)neighbors.add(a.key)
 }
 for(const n of scene.nodes){
  const old=byKey.get(n.key)
  n.heat+=((neighbors.has(n.key)?1:0)-n.heat)*(still?1:1-Math.exp(-dt*12))
  const v=screen(n,viewId()>=0,camera)
  v.r*=1+n.heat*(n.major ? .045 : .12)
  if(previous&&!old)v.alpha*=ease
  const start=old||project?.(v,true)
  if(start){
   for(const prop of ['x','y','r'])v[prop]=start[prop]+(v[prop]-start[prop])*ease
  }
  v.labelOpacity=previous&&!old?.text?ease:1
  v.source=n
  byKey.set(n.key,v)
 }
 nodes.push(...byKey.values())
 for(const [a,b] of scene.edges)edges.push([byKey.get(a.key),byKey.get(b.key)])
 if(previous)for(const [a,b] of previous.edges){
  const u=byKey.get(a.key),v=byKey.get(b.key)
  if(!u.source||!v.source)edges.push([u,v])
 }
 ctx.clearRect(0,0,width,height)
 for(const [a,b] of edges){
  const heat=Math.min(a.heat,b.heat)
  ctx.globalAlpha=Math.min(a.alpha,b.alpha)
  thread(a,b,heat)
 }
 hits=[]
 for(const n of nodes){
  if(n.alpha<=0)continue
  ctx.globalAlpha=n.alpha
  bead(n)
  if(n.source&&n.alpha>.5)hits.push(n)
 }
 for(const n of nodes.filter(v=>v.text&&v.alpha>0).sort((a,b)=>Number(b.major)-Number(a.major))){
  ctx.globalAlpha=n.alpha*(n.labelOpacity??1)
  label(n)
 }
 ctx.globalAlpha=1
 $('#scale').textContent=Math.round(camera.zoom*100)+'%'
 if(!still||now<settle||points.size)redraw()
}
function pick(x,y){
 return hits.findLast(n=>Math.hypot(n.x-x,n.y-y)<Math.max(11,n.major&&pattern.value!=='ink'?n.r*1.56:n.r+3)||(n.rect&&Math.abs(n.rect.x-x)<n.rect.w/2&&Math.abs(n.rect.y-y)<n.rect.h/2))
}
function clearTip(){redraw();hover=null;tip.hidden=true;canvas.style.cursor='grab'}
canvas.onpointerdown=e=>{
 canvas.setPointerCapture(e.pointerId);clearTip();distance=0
 down=points.size?null:e
 const h=pick(e.x,e.y)
 drag=down&&h?h.source:null
 dragging=false
 points.set(e.pointerId,e);canvas.style.cursor='grabbing'
}
canvas.onpointermove=e=>{
 const prev=points.get(e.pointerId)
 if(prev){
  points.set(e.pointerId,e)
  if(points.size===2){
   const [a,b]=points.values(),d=Math.hypot(a.x-b.x,a.y-b.y)
   if(distance)zoomBy(d/distance,(a.x+b.x)/2,(a.y+b.y)/2)
   distance=d
  }else{
   if(down&&Math.hypot(down.x-e.x,down.y-e.y)>4)dragging=true
   if(drag){
    drag.x+=(e.x-prev.x)/(unit*camera.zoom)
    drag.y+=(e.y-prev.y)/(unit*camera.zoom)
   }else{
    camera.x+=e.x-prev.x;camera.y+=e.y-prev.y
   }
   redraw()
  }
  return
 }
 const h=pick(e.x,e.y)
 if(!h)return clearTip()
 redraw();hover=h.key;canvas.style.cursor='pointer'
 tip.hidden=false
 tip.textContent=h.parent!=null?children[h.parent][h.k]+' · '+states[childLevel(h.parent,h.k)]:h.major?items[h.id].desc||'进入项目':states[db.levels[h.id]]+' · '+topics[h.id][5].length+' 个项目'
 tip.style.left=Math.max(0,Math.min(width-tip.offsetWidth-8,e.x+15))+'px';tip.style.top=Math.max(0,e.y-42)+'px'
}
canvas.onpointerleave=clearTip
canvas.onpointerup=canvas.onpointercancel=e=>{
 points.delete(e.pointerId);clearTip()
 const selected=drag
 drag=null;settle=performance.now()+1300
 if(e.type==='pointerup'&&down&&!dragging&&selected){
  if(selected.parent!=null){concept(selected.parent,selected.k);down=null;return}
  selected.major?openProject(selected.id):concept(selected.id)
 }
 down=null
}
canvas.onwheel=e=>{e.preventDefault();zoomBy(Math.exp(-e.deltaY*.001),e.x,e.y);clearTip()}
setMotion(still);home();connectMemory()
