// Local SVG artwork for the five Batch actions. All geometry uses a 244 × 500
// viewBox. Decorations and animation targets are created once per theme.
// The host component owns the buttons, current mode and animation lifecycle.
const ns = 'http://www.w3.org/2000/svg'
const TAU = Math.PI * 2
const spacing = TAU / 5
const q = (el, selector) => el.querySelector(selector)

export const batchSkins={
  cosmos:{name:'COSMOS',play:'공전 시작',parent:[122,210]},
  botanical:{name:'BOTANICAL',play:'가지 펼치기',parent:[122,359],pts:[[49,153],[179,206],[188,111],[55,261],[105,69]]},
  abyssal:{name:'ABYSSAL',play:'기포 띄우기',parent:[69,78],pts:[[174,90],[108,148],[48,225],[128,281],[188,344]]},
  ember:{name:'EMBER',play:'등불 밝히기',parent:[122,78],pts:[[49,154],[193,162],[51,299],[185,312],[122,225]]},
  washi:{name:'WASHI',play:'꽃 피우기',parent:[185,345],pts:[[53,111],[100,197],[187,243],[57,298],[162,77]]},
  glacier:{name:'GLACIER',play:'결정 펼치기',parent:[122,213],pts:[[46,150],[81,326],[174,309],[192,127],[110,76]]}
}

function add(parent,name,props={}){
  const el=document.createElementNS(ns,name)
  for(const [k,v] of Object.entries(props))el.setAttribute(k,v)
  parent.append(el)
  return el
}
function group(p,cls,props={}){return add(p,'g',cls?{class:cls,...props}:props)}
function line(p,d,stroke,w=1,a=1,attrs={}){
  return add(p,'path',{d,fill:'none',stroke,'stroke-width':w,'stroke-opacity':a,'stroke-linecap':'round','stroke-linejoin':'round',...attrs})
}
function area(p,d,fill,opacity=1,attrs={}){return add(p,'path',{d,fill,opacity,...attrs})}
function spot(p,x,y,r,fill,opacity=1){return add(p,'circle',{cx:x,cy:y,r,fill,opacity})}
function oval(p,x,y,rx,ry,fill,extra={}){return add(p,'ellipse',{cx:x,cy:y,rx,ry,fill,...extra})}
function paint(o,k,radial,attrs,stops){
  const id=o.prefix+'-'+k
  const g=add(o.defs,radial?'radialGradient':'linearGradient',{id,...attrs})
  for(const [off,color,opacity] of stops) add(g,'stop',{offset:off,'stop-color':color,'stop-opacity':opacity??1})
  return 'url(#'+id+')'
}
function glow(o,k,col,alpha=1){return paint(o,k,true,{},[[0,col,alpha],[.5,col,alpha*.32],[1,col,0]])}
function random(seed){
  return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
}
function glint(p,x,y,r,fill,opacity=1){
  return area(p,'M0 -1 Q.07 -.1 .73 0 Q.07 .1 0 1 Q-.07 .1 -.73 0 Q-.07 -.1 0 -1Z',fill,opacity,{transform:'translate('+x+' '+y+') scale('+r+')'})
}
function sceneBase(o){
  const holder=o.scene
  o.defs=add(holder,'defs')
  o.back=group(holder,'bm-detail')
  o.figure=group(holder,'bm-figure')
  o.top=group(holder,'bm-detail')
}
function place(b,x,y,offset=0){
  b.style.setProperty('--tx',x.toFixed(2)+'px')
  b.style.setProperty('--ty',(y+offset).toFixed(2)+'px')
}
function positionOrbit(o, phase){
  o.buttons.forEach((b,i)=>{
    const a=phase+spacing*i
    const ca=Math.cos(a),sa=Math.sin(a)
    place(b,122+78*ca,210+132*sa,13.5)
    b.style.setProperty('--spread',(ca*4.2).toFixed(2)+'px')
    b.style.setProperty('--depth',(.972+sa*.087).toFixed(3))
    if(!o.marks)return
    o.marks[i].setAttribute('transform','translate('+(122+78*ca).toFixed(2)+' '+(210+132*sa).toFixed(2)+')')
  })
}

// Space
function space(o){
  const sky=o.back,sys=o.figure,top=o.top
  const rand=random(304)
  const haze=glow(o,'haze','#9586f2',.17)
  const heat=glow(o,'nebula','#8e54ed',.2)
  const ice=glow(o,'ice','#79caff',.12)
  const sun=glow(o,'star','#c5daff',.58)
  oval(sky,206,350,95,192,heat,{transform:'rotate(42 206 350)'})
  oval(sky,42,131,56,166,ice,{transform:'rotate(26 42 131)'})
  for(let i=0;i<178;i++){
    const x=rand()*244,y=rand()*500,r=.27+rand()**5*1.04
    if(i%21===0)spot(sky,x,y,6,sun,.53)
    spot(sky,x,y,r,i%3?'#eeeaff':'#9fb3ff',.23+rand()*.68)
  }
  for(const [x,y,r] of [[48,55,3],[213,113,4],[20,204,2.8],[96,289,3.8],[34,379,4],[216,306,3.4],[185,455,3.3],[94,124,2.7]]){
    spot(sky,x,y,r*2.8,sun,.6);glint(sky,x,y,r,'#f9f4ff',.9)
  }
  line(sky,'M8 133 L25 101 L49 102 L59 89 M173 379 L189 382 L211 365 L227 377','#aea1f2',.55,.24)
  for(const [x,y] of [[8,133],[25,101],[49,102],[59,89],[173,379],[189,382],[211,365],[227,377]])spot(sky,x,y,1.2,'#ebe3ff',.72)
  const track=paint(o,'track',false,{x1:'20%',y1:'0%',x2:'65%',y2:'100%'},[[0,'#b2d5fe',.65],[.26,'#737fc1',.41],[.59,'#cab3ff',.85],[.92,'#9873db',.77],[1,'#d7caff',.84]])
  const extra=group(sys,'bm-detail')
  oval(extra,122,210,68,152,'none',{stroke:'#9793df','stroke-opacity':.3,'stroke-width':.78,transform:'rotate(12 122 210)'})
  oval(extra,122,210,64,112,'none',{stroke:'#b1b0fc','stroke-opacity':.24,'stroke-width':.8,'stroke-dasharray':'2 5',transform:'rotate(-21 122 210)'})
  oval(sys,122,210,78,132,'none',{stroke:track,'stroke-width':1.2})
  for(let i=0;i<60;i++){
    const a=TAU*i/60
    spot(extra,122+78*Math.cos(a),210+132*Math.sin(a),i%5?.65:1.3,'#dacdff',i%5?.57:.9)
  }
  o.marks=o.buttons.map(()=>group(sys,'bm-orb-point'))
  o.marks.forEach(g=>{spot(g,0,0,23,haze);spot(g,0,0,8,'#beb0eb',.2)})
  const globe=paint(o,'face',true,{cx:'.24',cy:'.11',r:'.88'},[[0,'#f4e8ff'],[.15,'#b8b4fa'],[.34,'#817adb'],[.52,'#5641a1'],[.75,'#34236c'],[.92,'#231441'],[1,'#704995']])
  const shadow=paint(o,'eclipse',true,{cx:'.36',cy:'.2',r:'.85'},[[0,'#2e1464',0],[.39,'#331762',.1],[.78,'#1d0e42',.45],[1,'#7552dc',.27]])
  const belt=paint(o,'belt',false,{x1:'0%',y1:'0%',x2:'95%',y2:'20%'},[[0,'#90b4ff',.07],[.15,'#ccd6ff',.97],[.32,'#fff5fc'],[.62,'#d7b4ff',.76],[.89,'#f4e1ff',.74],[1,'#f1c5ff',.18]])
  const glowCore=glow(o,'plasma','#b9a4ff',.76)
  spot(sys,122,210,76,glowCore)
  const ring=group(sys,'',{transform:'translate(122 210) rotate(-21)'})
  oval(ring,0,5,62,14,'none',{stroke:belt,'stroke-width':3.2})
  oval(ring,0,5,66,16.5,'none',{stroke:belt,'stroke-width':.65})
  const clip=add(o.defs,'clipPath',{id:o.prefix+'-planet'})
  spot(clip,122,210,44,'#fff')
  const planet=group(sys,'',{'clip-path':'url(#'+o.prefix+'-planet)'})
  spot(planet,122,210,44,globe)
  const belts=group(planet,'',{transform:'rotate(-21 122 210)'})
  area(belts,'M64 192Q115 206 183 186 L180 196 Q136 212 64 195Z','#f2dfff',.15)
  area(belts,'M68 227Q110 244 179 225L178 243Q110 254 70 237Z','#c799ed',.38)
  area(belts,'M63 179Q98 187 170 180L171 189 Q151 188 144 192Q107 197 67 184Z','#b4cdfa',.31)
  for(const [y,a] of [[175,.4],[179,.3],[187,.48],[192,.27],[198,.22],[202,.14],[221,.2],[228,.13],[236,.31],[240,.37],[243,.23],[247,.63]]){
    line(belts,'M67 '+y+' Q125 '+(y+12)+' 175 '+(y-2),'#eee7ff',a>.34?1.2:.68,a)
  }
  spot(planet,122,210,44,shadow)
  add(sys,'circle',{cx:122,cy:210,r:44,stroke:'#cdbbff','stroke-opacity':.61,'stroke-width':.86})
  line(sys,'M79 207 A44 44 0 0 1 118 166.4','#f2e6ff',1.2,.85)
  const near=group(sys,'',{transform:'translate(122 210) rotate(-21)'})
  line(near,'M-62 5 A62 14 0 0 0 62 5',belt,3.4,.79)
  line(near,'M-66 5 A66 16.5 0 0 0 66 5',belt,.9,.94)
  line(near,'M-58 5 A58 12 0 0 0 58 5','#c5b2ff',.62,.6)
  spot(top,89,181,14,sun)
  glint(top,89,181,5.6,'#fff9fe')
  glint(top,167,204,3.1,'#ececff',.86)
}
function cue(o,el,start,len,kind='stroke',target=-1){
  if(kind==='stroke')el.setAttribute('pathLength','1')
  o.seq.push({el,start,len,kind,target})
  return el
}
function growLine(o,p,d,stroke,w,a,t,dur,n=-1){
  return cue(o,line(p,d,stroke,w,a),t,dur,'stroke',n)
}
function bud(o,p,x,y,deg,size,grad,t,n=-1,shade='#daf0ac'){
  const anchor=group(p,'',{transform:'translate('+x+' '+y+') rotate('+deg+') scale('+size+')'})
  const sprout=group(anchor,'bm-sprout')
  area(sprout,'M0 0 Q-7 -12 1 -22 Q5 -27 3 -31 Q17 -17 10 -7 Q8 -3 0 0Z',grad)
  area(sprout,'M0 0 Q3 -10 4 -15 T3 -31 Q16 -14 8 -6Z',shade,.17)
  line(sprout,'M-.75 1 Q4 -7 4 -15 T3 -29 M3 -11 L.5 -15 M4 -14 L8 -19 M2 -6 L7 -10',shade,.64,.63)
  if(t!==null)cue(o,sprout,t,.18,'bud',n)
  return anchor
}

// Forest
function forest(o){
  const bg=o.back,tree=o.figure,r=random(5384)
  const gold=glow(o,'gold','#fadd75',.52)
  const mist=glow(o,'mist','#99cf87',.22)
  const sun=paint(o,'leaflit',false,{x1:0,y1:1,x2:'.45',y2:0},[[0,'#335b3b'],[.6,'#78ae5d'],[1,'#bedc82']])
  const fern=paint(o,'leaf',false,{x1:'35%',y1:'100%',x2:'60%',y2:'0%'},[[0,'#1c4a3e'],[.55,'#3b805b'],[1,'#89bb79']])
  const stem=paint(o,'sap',false,{x1:0,y1:1,x2:1,y2:0},[[0,'#916938'],[.36,'#b49451'],[.77,'#90ad61'],[1,'#b6c281']])
  const shade=paint(o,'shadow',false,{x1:0,y1:1,x2:0,y2:0},[[0,'#102b21'],[1,'#316444']])
  const beams=paint(o,'rays',false,{x1:'40%',y1:'0%',x2:'100%',y2:'100%'},[[0,'#e6e391',.13],[1,'#d1dfaa',0]])
  for(const [x,w] of [[5,14],[24,4],[35,32],[80,9],[109,15]]){
    area(bg,'M'+x+' 0 L'+(x+w)+' 0 l-121 294 h-'+(w*1.7)+'Z',beams)
  }
  for(let i=0;i<23;i++)spot(bg,r()*244,r()*407,3+r()*16,mist,.18+r()*.52)
  for(let i=0;i<43;i++)spot(bg,r()*244,26+r()*362,.37+r()*.95,'#faed9a',.14+r()*.47)
  for(const [x,y,s] of [[178,39,9],[22,222,7],[154,169,7],[36,340,8],[137,69,6],[87,183,6],[221,255,9],[202,367,7]]){
    spot(bg,x,y,s,gold,.87);spot(bg,x,y,1.25,'#fff7bc',.92)
  }
  for(const [dx,dy,sz,rot] of [[-4,108,1.7,73],[12,86,1.13,29],[21,60,.82,-46],[0,298,1.3,35],[235,26,1.05,-116],[209,35,1.26,-66],[242,21,1.6,-31],[242,306,1.5,-45],[230,301,1.1,-1],[242,417,1.8,-70],[217,405,1.6,-39],[5,421,1.24,8],[0,436,1.7,38],[24,412,.96,11]]){
    const leaf=bud(o,bg,dx,dy,rot,sz,shade,null,-1,'#8bb592')
    leaf.setAttribute('opacity',.52)
  }
  const under=group(tree,'bm-detail')
  const wood=group(tree,''),foliage=group(tree,'bm-detail')
  function limb(d,w,t,dl,idx=-1){
    growLine(o,under,d,'#122016',w+2.8,.65,t,dl,idx)
    growLine(o,wood,d,stem,w,.99,t,dl,idx)
    if(w>=3)growLine(o,wood,d,'#f2d999',.8,.62,t,dl,idx).setAttribute('transform','translate(-1.1 -.3)')
  }
  limb('M122 337 C134 307 108 285 120 252 C131 222 107 194 119 164 C130 138 105 110 105 69',3.5,0,.72,4)
  limb('M122 337 C132 315 114 280 125 249',5.6,0,.29)
  limb('M121 297 C93 291 108 250 77 250 Q63 250 55 261',2.3,.12,.29,3)
  limb('M119 265 C135 232 153 267 172 227 Q176 217 179 206',2.6,.21,.31,1)
  limb('M119 216 C99 174 97 208 81 172 C74 155 68 153 49 153',2.1,.34,.29,0)
  limb('M120 166 C145 118 148 118 170 112 Q178 110 188 111',2.2,.43,.3,2)
  const twigs=[
    ['M126 320Q139 306 159 304T197 282',1.3,.10,.22,3],
    ['M164 303Q183 283 178 274',.9,.22,.12,3],
    ['M98 270Q86 250 94 230',1.16,.24,.16,3],
    ['M95 263Q88 254 72 261',.9,.27,.13,3],
    ['M119 257Q107 236 110 221',1,.22,.18,1],
    ['M141 247Q156 224 148 208',1.26,.33,.22,1],
    ['M161 242Q182 248 200 262',1.06,.4,.16,1],
    ['M114 207Q130 177 151 178',1,.39,.18,0],
    ['M83 176 Q76 146 83 136 Q87 129 79 120',.96,.48,.16,0],
    ['M81 169Q77 138 45 124',1.1,.51,.19,0],
    ['M123 149Q115 121 139 100',1.25,.49,.17,2],
    ['M144 130Q166 146 156 160',1,.55,.2,2],
    ['M116 120Q99 112 83 113',1,.53,.17,4],
    ['M108 93Q120 86 128 72',.86,.6,.14,4]
  ]
  for(const a of twigs)limb(...a)
  const leaves=[
    [148,306,4,.71,.19,3],[153,305,57,.8,.22,3],[184,295,35,.82,.26,3],[196,283,79,.81,.29,3],[179,275,-24,.6,.33,3],
    [97,266,-36,.56,.29,3],[90,249,-50,.83,.3,3],[94,231,-12,.73,.37,3],[73,250,-76,.56,.39,3],
    [115,246,-37,.62,.29,1],[110,223,15,.7,.35,1],[150,229,-32,.75,.38,1],[149,208,-7,.85,.46,1],[188,254,68,.9,.5,1],[200,261,118,.57,.56,1],
    [118,182,-31,.65,.49,0],[150,178,30,.78,.52,0],[82,144,24,.74,.54,0],[79,120,-23,.64,.61,0],[59,132,-6,.75,.65,0],[45,124,-55,.79,.68,0],
    [127,123,-14,.68,.57,2],[139,101,25,.59,.62,2],[159,147,47,.65,.68,2],[156,160,118,.63,.73,2],[173,112,-24,.7,.72,2],
    [91,113,-42,.5,.59,4],[105,79,-70,.61,.69,4],[128,72,29,.59,.73,4],[120,325,-53,.62,.05,3],
    [124,333,45,.74,.09,3]
  ]
  leaves.forEach(([x,y,a,s,t,n],i)=>bud(o,foliage,x,y,a,s,(i%3===1)?sun:fern,t,n))
  const rootlight=glow(o,'rootlight','#a7bf67',.33)
  oval(tree,122,358,68,43,rootlight)
  line(tree,'M85 357 Q64 344 53 349 M159 357 Q177 343 195 347','#b5aa6d',1,.95)
  bud(o,tree,68,349,-54,.8,sun,null)
  bud(o,tree,64,348,-127,.63,fern,null)
  bud(o,tree,173,350,38,.83,sun,null)
  bud(o,tree,174,349,120,.65,fern,null)
  o.buttons.forEach((b,i)=>{
    b.style.setProperty('--angle',[-85,5,13,-89,-39][i]+'deg')
    cue(o,b,.555+[.095,-.04,.11,-.16,.158][i],.199,'tool',i)
  })
}

// Ocean
function ocean(o){
  const bg=o.back,foam=o.figure,rand=random(81)
  const rays=paint(o,'beam',false,{x1:0,y1:0,x2:0,y2:1},[[0,'#a5f5ff',.13],[1,'#99ecfd',0]])
  for(const [x,w] of [[18,3],[35,30],[78,14],[117,60],[186,4],[201,16],[235,30]]){
    area(bg,'M'+x+' 0 h'+w+' l-110 323 h-'+(w*1.82)+'Z',rays)
  }
  const blue=glow(o,'light','#52f7ff',.24)
  spot(bg,152,95,131,blue)
  for(let j=0;j<4;j++)line(bg,'M-6 '+(28+j*3)+' Q49 '+(54+j*2)+' 100 '+(32+j*3)+' T252 '+(23+j*3),'#95f1ff',.8,.22-j*.034)
  for(let i=0;i<73;i++)spot(bg,rand()*244,rand()*492,.32+rand()*.86,'#a9f5f8',.16+rand()*.41)
  const tide=paint(o,'tide',false,{x1:.2,y1:0,x2:.6,y2:1},[[0,'#ddffff',.18],[.45,'#6adcee',.73],[.85,'#6fcbf2',.52],[1,'#62dbea',.18]])
  for(let i=-2;i<3;i++){
    const d='M'+(188+i*10)+' 389 C'+(252+i*14)+' 284 '+(36+i*13)+' 329 '+(48+i*8)+' 225 S'+(198+i*12)+' 145 '+(174+i*8)+' 92 Q154 41 102 74'
    line(foam,d,tide,i===0?1.75:1,i===0?1:.52)
  }
  for(let j=0;j<3;j++)line(bg,'M-5 '+(330+12*j)+' C68 '+(272+8*j)+' 103 '+(398+5*j)+' 242 '+(363+14*j),'#55c3dc',.8,.26)
  const gloss=paint(o,'bubble',true,{cx:'.32',cy:'.27',r:'.78'},[[0,'#efffff',.85],[.17,'#8bdce2',.25],[.47,'#258caa',.07],[.8,'#70bdd9',.2],[1,'#a9f2ff',.49]])
  for(const [x,y,r] of [[19,164,6],[34,149,3],[90,109,3],[127,74,4],[156,145,6.4],[82,198,4],[38,282,4.3],[54,314,6],[153,212,8],[189,238,4],[179,188,5],[219,271,6],[76,365,4],[95,345,2],[141,366,8],[215,77,4],[175,57,2.6],[28,348,2.4]]){
    const orb=group(foam,'bm-detail')
    add(orb,'circle',{cx:x,cy:y,r,fill:gloss,stroke:'#91e3fd','stroke-opacity':.55,'stroke-width':.6})
    cue(o,orb,.05+rand()*.4,.51,'bubble')
  }
  o.buttons.forEach((b,i)=>{
    b.style.setProperty('--size',[43,35,42,34,46][i]+'px')
    cue(o,b,.077*(4-i),.55,'drift',i)
  })
}

// Lanterns
function lanterns(o){
  const bg=o.back,lit=o.figure,rnd=random(122)
  const light=glow(o,'flare','#fb8334',.55)
  const night=glow(o,'night','#db3b26',.23)
  for(let i=0;i<46;i++){
    const x=rnd()*244,y=rnd()*410
    spot(bg,x,y,.4+rnd()*.88,'#ffbb67',.21+rnd()*.62)
    if(i%3===0)spot(bg,x,y,7,light,.64)
  }
  for(let i=0;i<3;i++)area(bg,'M-6 '+(344+16*i)+' l37 -21 l37 32 l65 -17 l43 24 l48 -29 l42 40 V505 H-6Z',['#391b1c','#271519','#1b1016'][i],.85)
  line(lit,'M-5 47 Q52 79 84 79 M160 79 Q190 80 249 47','#eeb575',1,.6)
  line(lit,'M0 49 Q30 113 88 114 Q111 115 122 101 Q178 138 244 49','#eeb575',.7,.32)
  line(lit,'M-5 45 Q52 76 84 76 M160 76 Q190 77 249 45','#fa9e69',.8,.42)
  spot(bg,122,71,67,night)
  const anchors=[71,71,72,74,101]
  const positions=o.meta.pts
  positions.forEach(([x,y],i)=>{
    const top=anchors[i],t=[.03,.13,.28,.38,.2][i]
    const flash=group(lit,'bm-detail')
    spot(flash,x,y,54,light,.45)
    spot(flash,x,y,83,night,.61)
    line(lit,'M'+x+' '+top+' V'+(y-19),'#c58a61',1,.8)
    spot(lit,x,top,2.4,'#fac47d')
    line(lit,'M'+(x-4)+' '+(y-24)+' h8','#f59447',2)
    line(lit,'M'+x+' '+(y+52)+'v15 M'+(x-1.7)+' '+(y+59)+'v8 M'+(x+1.7)+' '+(y+59)+'v8','#bd6840',1)
    spot(lit,x,y+56,2.1,'#f1b36c')
    cue(o,flash,t,.41,'light',i)
    cue(o,o.buttons[i],t,.49,'lantern',i)
  })
}

// Cherry
function cherry(o){
  const bg=o.back,tree=o.figure,rnd=random(3517)
  const petal=paint(o,'silk',false,{x1:0,y1:1,x2:.8,y2:0},[[0,'#cc6279'],[1,'#fbb7bd']])
  const sun=paint(o,'sun',false,{x1:0,y1:0,x2:0,y2:1},[[0,'#f0b6a3',.5],[1,'#cf755a',.05]])
  spot(bg,193,323,55,sun)
  for(let i=0;i<110;i++){
    const x=rnd()*244,y=rnd()*498
    line(bg,'M'+x+' '+y+' l'+(rnd()*9-4.5)+' '+(rnd()*6-3),'#ad7855',.54,.14)
  }
  for(const [x,y,a] of [[36,55,63],[97,71,-42],[190,125,74],[65,228,8],[207,212,32],[139,297,-103],[169,301,-28],[198,370,84],[34,365,31],[120,347,-126],[226,56,-144],[12,191,66]]){
    const fall=group(bg,'')
    area(fall,'M0 0 C-9 -9 -1 -16 1 -16 L2 -13 Q3 -16 6 -16 Q10 -7 0 0Z',petal,.65,{transform:'translate('+x+' '+y+') rotate('+a+') scale(.74)'})
    cue(o,fall,.2+rnd()*.21,.53,'fall')
  }
  const branches=[
    ['M-9 375 Q29 348 61 356 L95 318 L116 275 L113 244 L85 215 L80 186 L63 163 L53 111',4.4,0,.58,0],
    ['M60 357 L57 298',2.6,.11,.23,3],
    ['M114 271 L155 240 L187 243',2.5,.26,.28,2],
    ['M114 247 Q115 215 100 197',2.25,.33,.21,1],
    ['M82 200 Q92 153 120 137 L134 101 L162 77',2,.42,.29,4],
    ['M75 175 L55 172 L31 152 M79 183 L69 210 L43 227',1.4,.44,.2,0],
    ['M113 282 Q97 259 79 260 L76 241 M107 295 L75 282',1.4,.29,.21,3],
    ['M95 317 L139 320 L149 303 M127 261 L138 226 L145 221',1.3,.23,.26,2],
    ['M154 240 L174 203 L197 182 M184 195 L210 198',1.4,.42,.19,2],
    ['M124 125 Q131 132 156 132 L182 146 L201 142 M133 102 L119 73 L87 66',1.05,.52,.24,4],
    ['M50 356 L97 361 L116 347',1.6,.14,.21,3]
  ]
  for(const [d,w,t,l,n] of branches){
    growLine(o,tree,d,'#6b3e36',w,.88,t,l,n)
    growLine(o,tree,d,'#dfaa83',w*.27,.69,t,l,n)
  }
  const blossoms=group(tree,'bm-detail')
  for(const [x,y,z,t,n] of [[80,258,6,.44,3],[76,242,9,.47,3],[43,227,7,.57,0],[60,220,5,.56,0],[28,150,8,.57,0],[91,154,5,.56,0],[98,359,6,.28,3],[120,346,6,.35,3],[151,300,7,.45,2],[146,222,7,.54,1],[198,180,8,.6,2],[210,198,5.5,.62,2],[172,204,5,.54,2],[158,133,7,.71,4],[198,145,10,.75,4],[188,136,5,.77,4],[87,66,6,.73,4],[100,67,4,.77,4]]){
    const anch=group(blossoms,'',{transform:'translate('+x+' '+y+') scale('+z*.0625+') rotate('+(rnd()*90)+')'})
    const flower=group(anch,'')
    for(let i=0;i<5;i++)area(flower,'M0 0 Q-10 -8 -3 -16 L0 -14 L3 -16 Q10 -8 0 0',petal,.83,{transform:'rotate('+(i*72)+')'})
    spot(flower,0,0,3.2,'#b25552')
    cue(o,flower,t,.205,'bud',n)
  }
  o.buttons.forEach((b,i)=>{
    cue(o,b,[.55,.47,.51,.3,.66][i],.255,'bloom',i)
  })
}

// Crystals
function crystals(o){
  const bg=o.back,ice=o.figure,rnd=random(793)
  const shine=paint(o,'glass',false,{x1:.2,y1:.1,x2:1,y2:.9},[[0,'#ffffff',.9],[.5,'#9cccfd',.22],[1,'#5c8ecb',.44]])
  const sun=glow(o,'winter','#ffffff',1)
  for(let i=0;i<3;i++){
    area(bg,['M-7 396 L56 343 L74 352 L133 288 L156 314 L193 301 L266 378 V506 H-7Z','M-7 402 L81 335 L127 385 L178 336 L202 346 L229 330 L249 319 V506 H-7Z','M-7 396 L23 367 L106 414 L162 384 L210 390 L255 357 V506 H-7Z'][i],['#bddbf3','#a6c7e5','#e2f1fb'][i],.6)
  }
  area(bg,'M105 319 L133 288 L152 310 L135 301 L128 312 L125 305Z','#ffffff')
  area(bg,'M49 359 L81 335 L112 369 L76 349 L74 353 L68 348Z','#ffffff',.88)
  for(let j=0;j<49;j++)spot(bg,rnd()*244,rnd()*410,.3+rnd()*1.4,'#fff',.8)
  for(const [x,y,s] of [[24,96,4.4],[175,61,5.2],[27,265,4.7],[137,376,5],[195,228,5.5],[219,273,3.8]]){
    spot(bg,x,y,12,sun,.85);glint(bg,x,y,s,'#71a4d3',.88)
  }
  const p=[['M87 202 L72 177 L46 150',-24,-14],['M96 238 L74 274 L81 326',-23,18],['M148 238 L180 258 L174 309',20,8],['M158 202 L178 177 L192 127',29,8],['M119 186 L106 147 L110 76',-27,-28]]
  const points=[[72,177],[74,274],[180,258],[178,177],[106,147]]
  const hub=[[87,202],[96,238],[148,238],[158,202],[119,186]]
  for(let i=0;i<5;i++){
    const [d,ax,ay]=p[i],[x,y]=points[i],[vx,vy]=o.meta.pts[i],[rx,ry]=hub[i],t=([1,4,3,2,0][i])*.093
    const shard=area(ice,'M'+rx+' '+ry+'L'+(x+ax*.57)+' '+(y+ay*.64)+'L'+vx+' '+vy+'L'+(x-ax*.61)+' '+(y-ay*.64)+'Z',shine,.86)
    cue(o,shard,t,.36,'light',i)
    growLine(o,ice,d,'#699bc9',1.45,.92,t,.38,i)
    const fork='M'+x+' '+y+' l'+ax+' '+ay+' M'+x+' '+y+' l'+(-ax)+' '+(-ay)
    growLine(o,ice,fork,'#6394c0',1,.79,t+.14,.27,i)
    const loz=group(ice,'',{transform:'translate('+x+' '+y+')'})
    const mark=area(loz,'M-5 0 L0 -6 L5 0 L0 6Z','#fff',1,{stroke:'#5389bd','stroke-width':1})
    cue(o,mark,t+.17,.3,'bud',i)
    cue(o,o.buttons[i],t+.28,.26,'shard',i)
  }
  area(ice,'M122 183L160 200V227L122 243L84 227V200Z',shine,1,{stroke:'#6c9fd2','stroke-width':1.2})
  area(ice,'M122 183L151 201L139 197L123 192L102 198Z','#fff',.85)
  line(ice,'M84 200L97 204L122 193L147 204L160 200M84 227L100 223L122 234L144 223L160 227','#6698c5',.7,.72)
}

function stopAll(o){
  for(const a of o.anims)a.cancel()
  o.anims.length=0
}
function animate(o,el,keys,ms,delay,ease='cubic-bezier(.2,.7,.25,1)'){
  const a=el.animate(keys,{duration:ms,delay,fill:'backwards',easing:ease})
  o.anims.push(a)
  a.onfinish=()=>{const n=o.anims.indexOf(a);if(n>=0)o.anims.splice(n,1)}
}
function unfold(o,only=-1){
  stopAll(o)
  if(typeof o.scene.animate !== 'function')return
  const whole=only===-1
  let offset=0,span=1
  if(!whole){
    const times=o.seq.filter(item=>item.target===only)
    offset=Math.min(...times.map(a=>a.start))
    span=Math.max(.35,Math.max(...times.map(a=>a.start+a.len))-offset)
  }
  const ms=whole?o.duration:285
  for(const item of o.seq){
    const {el,start,len,kind,target}=item
    if(!whole&&target!==only)continue
    const delay=ms*(start-offset)/span,time=ms*len/span
    if(kind==='stroke'){
      animate(o,el,[{strokeDasharray:'1 1',strokeDashoffset:1},{strokeDasharray:'1 1',strokeDashoffset:0}],time,delay,'cubic-bezier(.32,.06,.34,1)')
    }else if(kind==='bud'){
      animate(o,el,[{transform:'scale(.025) rotate(-15deg)',opacity:0},{transform:'scale(1)',opacity:1}],time,delay)
    }else if(kind==='tool'||kind==='bloom'||kind==='shard'){
      const f=q(el,'.bm-glyph'),lab=q(el,'.bm-tag')
      const a=kind==='bloom'?-42:kind==='shard'?20:(target===0||target===3?26:-26)
      f.style.transformOrigin=kind==='tool'?'50% 95%':'center'
      animate(o,f,[{transform:'scale(.22) rotate('+a+'deg)',opacity:whole?0:.46},{transform:'scale(1) rotate(0)',opacity:1}],time,delay)
      if(whole)animate(o,lab,[{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}],time*.8,delay+time*.21)
    }else if(kind==='bubble'){
      animate(o,el,[{transform:'translate(-4px,78px)',opacity:0},{transform:'translate(5px,34px)',opacity:.75},{transform:'translate(0,0)',opacity:1}],time,delay)
    }else if(kind==='drift'){
      animate(o,q(el,'.bm-glyph'),[{transform:'translate(-6px,40px) scale(.52)',opacity:.17},{transform:'translate(3px,11px) scale(.89)'},{transform:'translate(0,0) scale(1)',opacity:1}],time,delay)
      if(whole)animate(o,q(el,'.bm-tag'),[{opacity:.15},{opacity:1}],time,delay)
    }else if(kind==='light')animate(o,el,[{opacity:.04},{opacity:+(el.getAttribute('opacity')??'1')}],time,delay)
    else if(kind==='lantern'){
      const lamp=q(el,'.bm-glyph');lamp.style.transformOrigin='50% -37%'
      animate(o,lamp,[{transform:'rotate(-8deg)',opacity:.36},{transform:'rotate(4deg)',opacity:1,offset:.65},{transform:'rotate(0deg)',opacity:1}],time*1.14,delay,'ease-in-out')
    }else if(kind==='fall')animate(o,el,[{transform:'translate(-16px,-59px)',opacity:0},{transform:'translate(9px,-27px)',opacity:.92},{transform:'translate(0,0)',opacity:1}],time*1.1,delay,'ease-out')
  }
}
/**
 * @param {SVGSVGElement} scene
 * @param {HTMLButtonElement[]} buttons
 * @param {keyof typeof batchSkins} skin
 * @param {string} prefix
 */
export function createBatchScene(scene, buttons, skin, prefix) {
  const meta = batchSkins[skin]
  const duration = skin === 'botanical' ? 1180 : skin === 'washi' ? 1060 : 930
  const o = { scene, buttons, skin, prefix, meta, duration, anims: [], seq: [] }
  sceneBase(o)
  if ('pts' in meta) {
    buttons.forEach((button, i) => {
      const [x, y] = meta.pts[i]
      place(button, x, y, skin === 'ember' ? 16 : 14)
    })
  }
  const draw = { cosmos: space, botanical: forest, abyssal: ocean, ember: lanterns, washi: cherry, glacier: crystals }
  draw[skin](o)
  return {
    /** @param {number} angle */
    position(angle) { positionOrbit(o, angle) },
    play(index = -1) { unfold(o, index) },
    stop() { stopAll(o) },
    dispose() { stopAll(o); scene.replaceChildren() },
  }
}
