// Aggregate octave balance and early loss from air recordings, pooled across
// frets. Shrink large nulls toward a smooth steel-string prior: phone EQ,
// picking position and room modes cannot be separated from a single take.
const sixProfiles=[
 // second and third partial (dB), fundamental loss (/s), stiffness, pluck fraction
 [-3,-10,1.05,.000022,.174],[-7,-15,1.10,.000034,.184],
 [-10,-20,1.15,.000026,.19],[-15,-25,1.28,.000021,.218],
 [-9,-22,1.32,.000017,.222],[-6,-19,1.52,.000014,.227]
]
function sixEnabled(p){return p.firstString==='six'||p.firstString==='hybrid'||p.firstString==='live227'}
function modalPluck(e){
 const f=e.fx
 return e.s<6&&!e.mute&&!e.sweep&&!e.continuation&&!e.path&&!f.link&&!f.slide&&
  !f.entry&&!f.exit&&!f.glideIn&&!f.bend&&!f.vib&&!f.neckVib&&!f.legato&&
  !f.am&&!f.rake&&!f.fan&&!f.handTap&&!f.dead&&!f.tapH&&!f.caught&&
  !f.brush&&!f.fullStop&&!f.node&&!f.natural&&!f.octaveNode&&f.pitch==null&&f.pressure==null
}
// Pluck displacement projected on the modes of the current speaking length.
// A finite release width suppresses short waves under the thumb.
function modalRelease(e,h){
 const s=e.s,[second,third,,,position]=sixProfiles[s]
 const edge=e.fx.edge??(s>=3?.09:.49)
 const x=e.fx.wood228&&e.fx.pluckPoint?clamp(e.fx.pluckPoint,.08,.43):Math.min(.43,position*2**(e.f/15)+.012*Math.sin(e.beat*21+s))
 const shape=Math.sin(Math.PI*h*x)
 const db=h===1?0:h===2?second:h===3?third:third-13*Math.log10(h/3)
 const width=(s>=3?.137:.081)*(1.26-edge*.75)
 return (1+.07*(h-1))*10**(db/20)*Math.exp(-.5*width*width*(h*h-1))*
  (h===1?1:shape*1.28)*10**((edge-.45)*Math.log2(h)*.14)
}
// Distinct air, top and back modes. The first five indices are also the
// injection points of the existing hand/bridge contacts. Hz and decay /s.
const sixBoard=[[104,15,.56],[200,20,.51],[308,24,-.36],[391,32,.32],
 [512,39,-.25],[769,50,.19],[986,66,.16],[1113,73,-.12]]
function sixPort(){
 const norm=Math.hypot(...sixBoard.map(x=>x[2]))
 const angle=.0105
 return {norm,c:Math.cos(angle)-1,s:Math.sin(angle)}
}
// The recorded branch already carries the body. Shape its partial decay
// relative to the fundamental, with no second attack or pitch modulation.
function sixRadiation(ctx,e,output,start,duration){
 const f=e.fx
 if(e.s>=6||e.mute||f.dead||f.am||f.tapH)return output
 const hz=440*2**(((f.pitch??(e.midiOpen+e.f))-69)/12)
 const short=clamp(1-2**(-(e.f+e.capo)/12),0,.75)
 if(e.s<3&&e.f>0&&f.pitch==null&&!e.path&&!f.bend&&!f.handTap){
  // Common radiation loss for a short steel string, including rakes.
  // The bridge sees the same length when the player switches hands.
  const amount=clamp((short-.22)*3.4,0,1)*clamp((hz-230)/175,0,1)
  if(amount>0){
   const high=ctx.createBiquadFilter()
   high.type='highshelf';high.frequency.value=hz*1.65
   high.gain.setValueAtTime(-1.8*amount,start)
   high.gain.setTargetAtTime(-(e.sweep?9.5:6.5)*amount,start+.008,.019)
   high.connect(output);output=high
   // A short return stroke brushes the string with less nail. Retain
   // the lower partials even when the release is very close to the fret.
   const width=ctx.createBiquadFilter()
   width.type='highshelf';width.frequency.value=Math.max(2800,hz*4.7)
   width.gain.value=-amount*(3.5+4*(f.fastContact||0))
   width.connect(output);output=width
  }
 }
 if(e.sweep)return output
 const node=f.natural||f.octaveNode
 if(node||e.s<2&&f.airTake&&!e.path&&!f.leftVoice)
  return releasedTreble(ctx,e,output,start,hz,node)
 if(e.s<3&&f.directTake&&!f.airTake&&!e.path&&!f.bend&&e.f>0){
  // At shorter speaking lengths finger contact occupies more of the
  // string. The pick transient escapes before upper modes lose energy.
  const loss=clamp((hz-310)/270,0,1)*short
  const touch=f.leftVoice?1.08:1-.23*(f.edge??.5)
  const edge=ctx.createBiquadFilter(),body=ctx.createBiquadFilter()
  edge.type='highshelf';edge.frequency.value=Math.min(5800,hz*3.8)
  edge.gain.setValueAtTime(.4,start)
  edge.gain.setTargetAtTime(-10*loss*touch,start+.009,.024)
  body.type='peaking';body.frequency.value=hz*2;body.Q.value=2.6
  body.gain.setValueAtTime(-2.3*loss,start)
  body.gain.setTargetAtTime(-3.2*loss,start+.008,.025)
  body.connect(edge);edge.connect(output)
  return body
 }
 const shelf=ctx.createBiquadFilter()
 shelf.type='highshelf'
 shelf.frequency.value=Math.min(6700,Math.max(680,hz*2.45))
 const thumb=e.s>=3
 // Cap the correction well below the phone's measured spectral tilt.
 // The winding loses upper partials faster, while a nail keeps its edge.
 const tilt=[1.1,1.65,-1.7,-2.9,-2.35,-2.2][e.s]
 const attack=f.leftVoice?.25:thumb?.18:1.45
 shelf.gain.setValueAtTime(attack,start)
 shelf.gain.setTargetAtTime(tilt,start+Math.min(.022,duration*.24),thumb?.14:.081)
 shelf.connect(output)
 if(e.path||f.bend||f.vib||f.neckVib)return shelf
 const colour=ctx.createBiquadFilter()
 colour.type='peaking'
 colour.frequency.value=Math.min(8200,hz*[4.95,5.05,3.42,2.45,2.9,3.22][e.s])
 colour.Q.value=thumb?.85:1.35
 colour.gain.setValueAtTime(0,start)
 colour.gain.setTargetAtTime([.85,1.25,-1.75,-2.6,-1.8,-1.85][e.s],start+.008,.032)
 colour.connect(shelf)
 return colour
}
