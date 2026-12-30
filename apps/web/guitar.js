// Drawing units are mm. A 14-fret steel-string body viewed 24 degrees
// off normal. Projecting depth separately exposes the waist of the rim.
function strikeInstrument(){
 const scale=650,angle=24*Math.PI/180,k=Math.cos(angle),z=Math.sin(angle)
 const saddle=505-scale*2**(-14/12)
 const fret=n=>saddle+scale*2**(-n/12)
 const wood=random(38291)
 const body='M0 0 C0 -138 51 -206 165 -206 C242 -206 266 -143 308 -143 C335 -143 357 -160 400 -160 C465 -160 505 -105 505 0 C505 105 465 160 400 160 C357 160 335 143 308 143 C266 143 242 206 165 206 C51 206 0 138 0 0Z'
 const line=(x,y,u,v,c,w,opacity=1)=>'<path d="M'+x+' '+y+'L'+u+' '+v+'" stroke="'+c+'" stroke-width="'+w+'" opacity="'+opacity+'"/>'
 const disk=(x,y,r,fill,stroke='none',thick=1)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+thick+'"/>'
 const gradient=(id,colors,vertical=true)=>'<linearGradient id="'+id+'" x2="'+(+!vertical)+'" y2="'+(+vertical)+'">'+colors.map((color,j)=>'<stop offset="'+j/(colors.length-1)+'" stop-color="'+color+'"/>').join('')+'</linearGradient>'
 const face=x=>'<g transform="scale(1 '+k+')">'+x+'</g>'
 const surround=(color,width,fill='none')=>'<path d="'+body+'" stroke="'+color+'" stroke-width="'+width+'" fill="'+fill+'"/>'
 const grain=Array.from({length:560},(_,i)=>{
  const y=(wood()-.5)*417
  const a=y+wood()*1.5
  return '<path d="M-1 '+y+'Q 290 '+a+' 508 '+(y+wood()*1.7)+'" fill="none" stroke="'+(wood()>.47?'#7e431b':'#ffffce')+'" opacity="'+(.022+wood()*.138)+'" stroke-width="'+(.12+wood()*.94)+'"/>'
 }).join('')
 let top=surround('#332015',4,'url(#spruce)')+'<g clip-path="url(#faceClip)">'+grain+line(0,0,505,0,'#482101',1,.17)+
  '<rect x="0" y="-207" width="505" height="415" fill="url(#sunburst)"/>'+
  surround('#f6dfac',12)+surround('#362519',9)+surround('#f9dfb2',6)+surround('#29190e',2)+'</g>'
 // Thin black/cream rings surround an inset sound hole.
 for(const [radius,color] of [[64,'#432919'],[63,'#f5d9a2'],[62,'#3e2412'],[61,'#d6a164'],[59,'#301713'],[57,'#dbb989'],[56,'#366960'],[53,'#fff1c6'],[52,'#331d13'],[51,'#d9a66c'],[49.5,'#6e4528'],[48.5,'url(#cavity)']])
  top+=disk(352,0,radius,color)
 for(let j=0;j<104;j++){
  const t=j*Math.PI/52
  top+=line(352+Math.sin(t)*53,Math.cos(t)*53,352+Math.sin(t+.021)*56,Math.cos(t+.021)*56,'#fbe9bd',1.7,.76)
 }
 // Bridge wings taper toward the extremities. Six pins sit behind the saddle.
 top+='<g transform="translate('+saddle+' 0)"><path d="M-16 -78L10 -78Q15 -78 14 -71L13 71Q14 78 10 78H-16Q-19 78 -16 68C-9 40 -30 42 -30 0C-30 -42 -9 -40 -16 -68Z" fill="url(#bridgeWood)" stroke="#401f12" stroke-width="1.4"/>'+
  line(-19,-38,-19,38,'#f2b980',1,.3)+line(1,-36,-3.3,36,'#100a09',6)+line(1,-36,-3.3,36,'#f4e2b9',3.7)+'</g>'
 // String centres converge from 55 mm at the bridge to 35 mm at the nut.
 const spread=x=>55-20*(x-saddle)/scale
 const half=x=>spread(x)/2+4
 const board=fret(20)-5
 top+='<path d="M'+board+' '+(-half(board))+'L660 '+(-half(660))+'V'+half(660)+'L'+board+' '+half(board)+'Z" fill="url(#ebony)" stroke="#291510" stroke-width="3"/>'
 for(let i=0;i<51;i++){
  const r=wood()-.5
  top+=line(board,half(board)*2*r,660,half(660)*2*r,'#b28b68',wood()*1.4,wood()*.23)
 }
 for(let n=20;n>=8;n--){
  const x=fret(n),h=half(x)
  top+=line(x,-h,x,h,'#110d0a',3.7)+line(x,-h,x,h,'#ab9180',2.6)+line(x+.6,-h,x+.6,h,'#fff7dd',1.15)
  if([9,12,15,17,19].includes(n))for(let cy of (n===12?[-11,11]:[0]))top+=disk((x+fret(n-1))/2,cy,3.1,'#dedac4','#533d33',.7)
 }
 for(let j=0;j<6;j++){
  const y=(j-2.5)*11,u=(j-2.5)*spread(660)/5,x=saddle-13-j*.6
  const gauge=[.305,.406,.61,.812,1.067,1.346][j]
  top+=disk(x,y,3.7,'#f4e3be','#130c07',1.2)+disk(x,y,1.4,'#322117')+
    line(x,y+2,660,u+2,'#090908',gauge+.9,.48)+line(x,y,660,u,'#3c2c1d',gauge+1.05,.76)+line(x,y,660,u,j<2?'#ffffed':'#f9dc9d',gauge+.42)
 }
 const depth=118*z,taper=18*z/505
 let rim=''
 for(let j=0;j<=14;j++){
  const ratio=1-j/14
  rim+='<g transform="matrix(1 '+(-taper*ratio)+' 0 '+k+' 0 '+depth*ratio+')">'+surround(j===0?'#b59370':j===1?'#29150d':'#331910',j===0?4:1,'url(#rimWood)')+'</g>'
 }
 const en=typeof window!=='undefined'&&window.GenmuI18n?.getLang?.()==='en'
 const spotName=j=>(en&&typeof GENMU_STRIKE_EN!=='undefined'&&GENMU_STRIKE_EN.spots?.[j]?.name)||spots[j].name
 const points=[[87,5],[235,78*k],[303,-52*k],[428,-87*k],[311,143*k+21]]
 const targets=points.map(([x,y],j)=>'<g class="strikePin" data-loc="'+j+'" transform="translate('+x+' '+y+')" aria-hidden="true"><title>'+spotName(j)+'</title>'+
  disk(0,0,35,'transparent')+disk(0,0,29,'none')+disk(0,0,18,'#1d2225')+'<text text-anchor="middle" y="6">'+(j+1)+'</text></g>').join('')
 return '<svg class="instrument" viewBox="-33 -224 658 490" aria-label="'+(en?'Acoustic guitar body strike positions (angled top and side rim)':'吉他敲击位置，斜视面板和琴腰侧板')+'">'+
 '<defs>'+gradient('spruce',['#e0aa65','#e9b875','#f4cf96','#f0c58b','#d89550'])+
 gradient('rimWood',['#311711','#71371f','#9e5333','#3b1911','#6c3824','#974d2d','#3f1e15'],false)+
 gradient('bridgeWood',['#301911','#663922','#2f1b14','#442617','#24150f'],false)+
 gradient('ebony',['#271712','#473025','#30211c','#281914'])+
 gradient('cavity',['#100d0a','#1e120a','#3a2416'])+
 '<radialGradient id="sunburst"><stop offset=".57" stop-color="#b46f2d" stop-opacity="0"/><stop offset="1" stop-color="#88401d" stop-opacity=".36"/></radialGradient>'+
 '<clipPath id="faceClip"><path d="'+body+'"/></clipPath></defs>'+
 rim+face(top)+targets+'</svg>'
}
