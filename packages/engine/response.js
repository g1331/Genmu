
// A pickup records a narrow band of bridge motion. Leave the broadband
// attack and the damped steel partials on independent time constants.
function directResponse(ctx,e,output,t,dur){
 const f=e.fx,hz=440*2**((e.midiOpen+e.f-69)/12)
 let head=output
 function shape(type,w,q,early,late,time,relative=false){
  const b=ctx.createBiquadFilter()
  b.type=type;b.frequency.setValueAtTime(w,t);b.Q.value=q
  if(relative&&e.path)for(const p of e.path){
   b.frequency.setValueAtTime(w*2**(p.from/12),t+p.begin)
   b.frequency.exponentialRampToValueAtTime(w*2**((p.from+p.step)/12),t+p.at)
  }
  b.gain.setValueAtTime(early,t)
  b.gain.setTargetAtTime(late,t+.017,time)
  b.connect(head);head=b
 }
 const nail=f.edge??.43,soft=clamp((85-e.velocity)/39,0,1)
 const held=f.leftVoice||e.path
 const lift=f.link==='pull'
 const z=clamp((hz-190)/150,0,1)
 if(f.airTake){
  // Open treble strings terminate at the nut. Unlike a stopped note,
  // there is no fingertip behind the fret absorbing upper modes.
  const open=e.f===0&&!held
  // Origin 25 has a late, rising 13th partial. Follow its transposition
  // rather than cutting the presence band across all recordings.
  if(e.sixBody&&f.micOrigin===25)shape('peaking',hz*13.09,26,0,-16,.095)
  // Doubling the same pitch also doubles the upper-mode emphasis of
  // the individual string responses. Keep the attack, ease the sustain.
  if(f.unison)shape('highshelf',Math.max(1150,hz*4),.7,0,-6,.063)
  if(open){
   shape('peaking',hz*3,4.3,3.3,4.45,.033)
   shape('peaking',1650,1.6,1.55,2.35,.07)
   shape('highshelf',3650,.8,2.25,1.55,.048)
  }
  shape('highshelf',2300,.8,1.4+4*(nail-.48),-3.5-1.5*soft,.058)
  shape('peaking',hz*2,2.3,open&&e.s===2?-.7:1.6,open&&e.s===2?-1.4:1.75,.066,true)
  shape('peaking',hz*3,2.6,open?1.3:-1.8,held?-6:open?.7:-3.5,.085,true)
  shape('peaking',1600,1.4,.3,1.1,.071)
  return head
 }
 shape('highshelf',2780,.8,1.8+4*(nail-.48)-(held?.8:0),-3.4-2.3*soft-(e.path?2.1:lift?-2.5:0),.086)
 shape('peaking',hz*3,3.2,-.4,-.7-(held?4.3:0),.042,true)
 shape('peaking',hz*1.02,3.3,-.8,.15+(lift?1.25:.25)*z,.056,true)
 shape('peaking',1720,1.2,1.85,1.4,.05)
 return head
}
