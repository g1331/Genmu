;(function(){
// Full-Workspace "技巧与音效全览" (Sound & Technique Explorer) for Genmu 2.28.
// Three integrated studio views:
//   1. 演奏技巧百科 (49 real-time guitar techniques across 6 groups, mini 6-string TABs,
//      instant search, 1-click live audition, loop, and live bank/event telemetry).
//   2. 琴箱敲击矩阵 (Full 5 body spots x 5 hand surfaces = 25 acoustic guitar body strikes
//      + PM palm kick + percussive slap, with live force slider & row/all preview).
//   3. 底层音效与采样库 (Direct raw audition of embedded contact, percussion, harmonics,
//      7-layer native bass, mutes, hammer-on, and 6-string steel banks with quarantine badges).

 const isEn=()=>typeof GenmuI18n!=='undefined'&&GenmuI18n?.getLang?.()==='en'
 const TECH_CATS=[
  {id:'all',label:'全部技巧',enLabel:'All Techniques'},
  {id:'basic',label:'基础与把位',enLabel:'Basics & Positions'},
  {id:'harm',label:'泛音家族',enLabel:'Harmonics'},
  {id:'strum',label:'扫弦与轮扫',enLabel:'Strums & Rolls'},
  {id:'mute',label:'闷音与制音',enLabel:'Mutes & Chokes'},
  {id:'slap',label:'拍弦与打击',enLabel:'Slaps & Percussion'},
  {id:'legato',label:'连奏与表情',enLabel:'Legato & Expression'},
 ]
 const TAG_EN={'基础':'Basic','泛音':'Harmonic','扫弦':'Strum','闷音':'Mute','拍弦':'Slap','连奏':'Legato'}
 function localizeTab(tab){
  if(!isEn()||!tab)return tab
  const rep=[
   ['指板拍','Board Slap'],['六弦大扫','6-Str Strum'],['六弦全拍止弦','6-Str Choke'],['五弦大扫','5-Str Strum'],
   ['小轮扫','Ras.'],['指弹旋律','Pick Mel'],['指弹','Pick'],['开放和弦','Open Chord'],['开放','Open'],
   ['高音同步跟拨','Treble Pluck'],['旋律跟拨','Mel Pluck'],['全6弦','All 6 Str'],['全六弦','All 6 Str'],
   ['拍止','Slap Mute'],['制音扫','Muted'],['同击','AM'],['下扫','Down'],['上扫','Up'],['大扫','Strum'],
   ['慢扫','Slow Roll'],['一拨到底','Legato'],['重拨','Re-pick'],['护弦','PM'],['和弦','Chord'],
   ['低音','Bass'],['指肚','Flesh'],['指甲','Nail'],['干净','Clean'],['轻碰','Light'],['突出','Heavy'],
   ['按品','Fret'],['泛音','Harm'],['轻','Lt '],['重','Hard'],['拍','Tap'],['弦',' Str'],['品','fr'],
  ]
  let s=tab
  for(const [zh,en] of rep)s=s.split(zh).join(en)
  return s
 }
 const TECH_EN={
  basic_s1:{sym:'Str 1',name:'1st String High Steel (Open → Fret 12)',desc:'Ascending 1st-string phrase from open E to fret 12 for bright steel attack and sustain.'},
  basic_mid:{sym:'Str 2–3',name:'Mid-High Singing Melody (Strings 2–3)',desc:'Mid-neck melody on strings 2–3 highlighting midrange resonance and string transitions.'},
  basic_wound:{sym:'Str 4–5',name:'Wound Bass Clarity (Strings 4–5)',desc:'Alternating phosphor-bronze wound strings 4–5 for low-mid definition and warmth.'},
  basic_drop_bass:{sym:'Drop C♯2',name:'6th-String Native 7-Layer Bass',desc:'Drop C♯2 native 7-velocity bass recordings with full 40–100 Hz low-end weight.'},
  basic_drop_c:{sym:'Drop C2',name:'Low Drop C2 Open Bass',desc:'Native Drop C2 (65.4 Hz) bass string comparing soft and hard pluck response.'},
  basic_arp:{sym:'Arp',name:'6-String Full-Range Arpeggio (Em9)',desc:'Sequential Em9 arpeggio from string 6 to 1 verifying tonal consistency across all six strings.'},
  basic_repluck:{sym:'Re-pluck',name:'Fast Same-String Re-pluck (Round Robin)',desc:'Eight consecutive 16th re-plucks on string 1 testing round-robin takes and prior-note damping.'},
  basic_nail_pad:{sym:'Flesh↔Nail',name:'Attack Timbre: Flesh vs. Nail',desc:'First two notes at 0% flesh, next two at 100% nail, contrasting spectral brightness.'},
  basic_buzz_levels:{sym:'B Buzz',name:'Fret Buzz Levels (Clean → Light → Heavy)',desc:'Open 6th string comparing Clean, Light, and Heavy left-hand fret buzz intensity.'},
  harm_nh_6str:{sym:'N.H. 12',name:'12th-Fret Natural Harmonics · All 6 Strings',desc:'Real recorded 12th-fret natural harmonics across all 6 strings with wooden room decay.'},
  harm_nh_7:{sym:'N.H. 7',name:'7th-Fret Natural Harmonics (P3 Twelfth)',desc:'3rd-partial harmonics at fret 7 showcasing bell-like upper clarity and decay.'},
  harm_nh_5:{sym:'N.H. 5',name:'5th-Fret Natural Harmonics (P4 Double Octave)',desc:'4th-partial harmonics at fret 5 testing high-register sustain and natural decay.'},
  harm_nh_chord:{sym:'N.H. Chord',name:'Multi-String Natural Harmonic Chord',desc:'Simultaneous 12th-fret natural harmonics on strings 1–4 for rich multi-string bloom.'},
  harm_ah_single:{sym:'A.H.',name:'Artificial Harmonics (+12 Fret Octave)',desc:'Fretted notes touched 12 frets higher by the right hand for singing octave harmonics.'},
  harm_ah_phrase:{sym:'A.H. Phrase',name:'Artificial Harmonics + Fretted Notes',desc:'Alternating real fretted notes and artificial harmonics to check seamless timbre blend.'},
  harm_taph_chord:{sym:'T.H. 12→19',name:'Chord Tap Harmonics (6-Str 12 → 4-Str 19)',desc:'Percussive 12th and 19th-fret tap harmonics combining fret impact, open bloom, and chime.'},
  harm_taph_bass:{sym:'T.H. + Bass',name:'Tap Harmonics + Fretted Power Bass',desc:'Left-hand fretted power bass paired with rapid 12/19-fret tap harmonics and full 6-string close.'},
  harm_tapah:{sym:'T.A.H.',name:'Tapped Artificial Harmonics (Ballad Bridge)',desc:'Left hand frets notes while right hand vertically taps +12 frets for percussive octave chimes.'},
  harm_star_cascade:{sym:'N.H.+A.H.',name:'Interleaved Harmonic Cascade (N.H. + A.H.)',desc:'Flowing phrase alternating natural and artificial harmonics with smooth same-string continuity.'},
  harm_roll:{sym:'Ras.◇',name:'6-String Rasgueado Harmonics (5th Fret)',desc:'Three-finger rasgueado roll across 5th-fret harmonics resolving into an open chord.'},
  strum_down:{sym:'↓ Down',name:'Full 6-String Downstroke (G → Cadd9)',desc:'Full 5–6 string downstrokes balancing low-end body punch with sparkling trebles.'},
  strum_up:{sym:'↑ Up',name:'Bright Treble Upstroke (↓ ↑ Alternating)',desc:'Contrasts low-to-high downstrokes with crisp treble-focused upstrokes.'},
  strum_spread:{sym:'Slow Roll',name:'Slow Arpeggiated Strum (180 ms Spread)',desc:'Slow 180 ms brush across five steel strings letting each string ring independently.'},
  strum_16th_run:{sym:'16th Run',name:'16th-Note Alternating Strum Run',desc:'Continuous 16th-note down-up strumming with groove swing and downbeat accents.'},
  strum_roll2:{sym:'Ras.×2',name:'2-Finger Rasgueado (×2)',desc:'Two rapid finger flicks into a full Em chord for crisp percussive energy.'},
  strum_roll3:{sym:'Ras.×3',name:'3-Finger Rasgueado (×3)',desc:'Three-finger flamenco-style roll into an Em chord with denser rhythmic texture.'},
  strum_vs_pick:{sym:'Dynamics',name:'Fingerpicking into Full 5-String Strum',desc:'Transitions from delicate fingerpicking into broad 5-string downstrokes and back.'},
  mute_xx_groove:{sym:'×× Groove',name:'16th-Note Dead-Strum Groove (CHUK-ka)',desc:'Real muted-string samples combined with tight brush attacks for percussive 16th groove.'},
  mute_light_return:{sym:'Light ↑',name:'Light Muted Return Upstroke',desc:'Soft dead-note return upstroke bridging main downbeats effortlessly.'},
  mute_single_dead:{sym:'× Single',name:'Single-String × Dead-Note Syncopation',desc:'Left-hand light touch damping a single bass string for syncopated rhythmic punctuation.'},
  mute_pm_light:{sym:'P.M. Light',name:'Pitched Palm Mute (Light 30% Pressure)',desc:'Light bridge palm muting (30%) preserving warm bass pitch and controlled decay.'},
  mute_pm_tight:{sym:'P.M. Tight',name:'Pitched Palm Mute (Tight 82% Pressure)',desc:'Firm bridge palm muting (82%) yielding tight, punchy percussive bass pulses.'},
  slap_rht_single:{sym:'RHT Solo',name:'Right-Hand Vertical Tap + Slide Out (Fret 12)',desc:'Single-finger vertical tap on string 6 fret 12 followed by a downward slide out.'},
  slap_rht_open:{sym:'RHT Open',name:'Right-Hand Open-Bass Slap Tap (Strings 4–6)',desc:'Vertical slap-tap onto Drop C♯2 open bass strings with crisp fret-wire transient.'},
  slap_rht_chord:{sym:'RHT Chord',name:'Right-Hand Slap Chord (Open Voicing)',desc:'Vertical percussive tap ringing an entire open chord, contrasting standard strums.'},
  slap_board:{sym:'Board Slap',name:'Board Slap (Fretboard & Top Percussion)',desc:'Flat-palm strike onto fretboard end and top while muting strings for low thump + fret click.'},
  slap_dead_6:{sym:'6-Str Slap',name:'6-String Slap Mute (Full Choke)',desc:'Full 6-string vertical percussive slap instantly choking ringing strings.'},
  slap_dead_bass:{sym:'Bass Slap',name:'Syncopated Bass-Pair Slap Mute',desc:'Alternates open RHT bass notes with tight 2-string bass slap mutes.'},
  slap_ta_solo:{sym:'TA Solo',name:'Thumb Attack · Isolated 6th-String Strike',desc:'Side of thumb strikes string 6 against the frets for combined body thump and metallic snap.'},
  slap_ta_melody:{sym:'TA + Mel',name:'Thumb Attack + Simultaneous Treble Pluck',desc:'Thumb strikes string 6 while index/middle fingers simultaneously pluck treble melody.'},
  slap_am_pair:{sym:'AM / AM↓',name:'Attack Mute Comparison (AM → AM↓ → Dead)',desc:'Nail strike + palm thump comparing simultaneous AM, AM brush downstroke, and muted AM.'},
  leg_hammer:{sym:'H Hammer',name:'Hammer-On Ascending Legato',desc:'Single pluck followed by two left-hand hammer-ons preserving continuous string vibration.'},
  leg_pull:{sym:'P Pull',name:'Pull-Off Descending Legato',desc:'Fretted pluck followed by clean descending pull-offs to the open string.'},
  leg_trill:{sym:'H-P Trill',name:'Fast Hammer/Pull Trill (H-P-H-P)',desc:'Rapid 16th-note same-string hammer-on / pull-off alternation.'},
  leg_slide:{sym:'S Legato',name:'Legato Slide (Ascending & Descending)',desc:'One pluck gliding smoothly across frets with subtle wound-string finger squeak.'},
  leg_shift_slide:{sym:'S· Shift',name:'Shift Slide (Re-picked Destination)',desc:'Glides into the target fret with a fresh right-hand re-pluck on arrival.'},
  leg_entry:{sym:'↗ ↘ In',name:'Grace Slide In (Below ↗ / Above ↘)',desc:'Quick ornamental slide-in from 2 frets below or 2 frets above the target pitch.'},
  leg_exit:{sym:'Slide Out',name:'Release Slide Out (Up ↗ / Down ↘)',desc:'Smooth upward or downward glide off the target note into silence.'},
  leg_vibrato:{sym:'∿ Vib',name:'Natural Vibrato + Open-String Resonance',desc:'Singing fret-7 melody with periodic left-hand vibrato over a ringing open 6th string.'},
 }

 const DROP_CS=[64,59,54,49,44,37]
 const DROP_D=[64,59,55,50,45,38]
 const DROP_C=[64,59,55,50,45,36]

 const col=(mode,v,notes,extra={})=>{
  const c={...column(mode,v),...extra}
  for(const [s,f,fx] of notes){
   c.f[s]=f
   if(fx){c.fx??={};c.fx[s]={...fx}}
  }
  return c
 }

 const makeProj=(opts,cols,hits=[])=>{
  const p=blank()
  Object.assign(p,{
   title:'音效全览',
   bpm:opts.bpm??114,
   base:opts.bpm??114,
   tuning:opts.tuning?[...opts.tuning]:[...std],
   capo:opts.capo??0,
   resonate:opts.resonate!=null?opts.resonate:state.resonate,
   withBody:true,
   hitVolume:project?.hitVolume??74,
   tone:project?.tone??toneDefaults.tone,
   room:opts.room!=null?opts.room:state.room,
   buzz:opts.buzz!=null?opts.buzz:(project?.buzz??toneDefaults.buzz),
   mutePressure:opts.mutePressure!=null?opts.mutePressure:toneDefaults.mutePressure,
   firstString:'wood228',
  })
  const b=bar(4,4)
  b.len=opts.len??3840
  b.cols=cols
  if(hits.length)b.hits=hits
  p.bars=[b]
  return p
 }

 // 49 complete playable acoustic guitar technique demos
 const TECHNIQUES=[
  // ========== 1. 基础与把位 (9) ==========
  {
   id:'basic_s1',cat:'basic',tag:'基础',sym:'1 弦',name:'一弦高音钢弦（空弦 → 12 品）',
   tab:'e|--0--5--7--12--',
   desc:'1 弦空弦至 12 品上行，检查高音钢弦起音与余韵。',
   build:v=>makeProj({bpm:112,len:3360},{
    0:col('pick',v,[[0,0,{len:480}]]),
    480:col('pick',Math.round(v*.96),[[0,5,{len:480}]]),
    960:col('pick',v,[[0,7,{len:480}]]),
    1440:col('pick',Math.min(127,Math.round(v*1.04)),[[0,12,{len:1440}]]),
   }),
  },
  {
   id:'basic_mid',cat:'basic',tag:'基础',sym:'2–3 弦',name:'中高频歌唱旋律（2–3 弦）',
   tab:'B|----3---5--3--\nG|--2---4-------',
   desc:'2–3 弦中把位旋律句，检查中频共鸣与换弦音色衔接。',
   build:v=>makeProj({bpm:106,len:3360},{
    0:col('pick',v,[[2,2,{len:480}]]),
    480:col('pick',Math.round(v*.96),[[1,3,{len:480}]]),
    960:col('pick',Math.round(v*.94),[[2,4,{len:480}]]),
    1440:col('pick',Math.min(127,Math.round(v*1.02)),[[1,5,{len:480}]]),
    1920:col('pick',Math.round(v*.94),[[1,3,{len:1200}]]),
   }),
  },
  {
   id:'basic_wound',cat:'basic',tag:'基础',sym:'4–5 弦',name:'缠弦中低音颗粒（4–5 弦）',
   tab:'D|----0---2--4--\nA|--0---2-------',
   desc:'4–5 弦磷铜缠弦交替拨响，对比中低音颗粒与缠弦明度。',
   build:v=>makeProj({bpm:108,len:3360},{
    0:col('pick',v,[[4,0,{len:480}]]),
    480:col('pick',Math.round(v*.95),[[3,0,{len:480}]]),
    960:col('pick',Math.round(v*.96),[[4,2,{len:480}]]),
    1440:col('pick',v,[[3,2,{len:480}]]),
    1920:col('pick',Math.min(127,Math.round(v*1.04)),[[3,4,{len:1200}]]),
   }),
  },
  {
   id:'basic_drop_bass',cat:'basic',tag:'基础',sym:'Drop C♯2',name:'六弦原生 7 层低音下潜',
   tab:'C#|--0---3---5---7--',
   desc:'Drop C♯2 原生 7 力度层低音采样，40–100 Hz 低频扎实。',
   build:v=>makeProj({bpm:108,tuning:DROP_CS,len:3360},{
    0:col('pick',v,[[5,0,{len:720}]]),
    720:col('pick',Math.round(v*.94),[[5,3,{len:480}]]),
    1200:col('pick',Math.round(v*.98),[[5,5,{len:480}]]),
    1680:col('pick',Math.min(127,Math.round(v*1.06)),[[5,7,{len:1440}]]),
   }),
  },
  {
   id:'basic_drop_c',cat:'basic',tag:'基础',sym:'Drop C2',name:'超低 Drop C2 开放低音',
   tab:'C|--0---0(重)---2--',
   desc:'Drop C2 原生六弦低音（65.4 Hz），对比轻重力度响应。',
   build:v=>makeProj({bpm:104,tuning:DROP_C,len:2880},{
    0:col('pick',Math.round(v*.82),[[5,0,{len:720}]]),
    720:col('pick',Math.min(127,Math.round(v*1.12)),[[5,0,{len:960}]]),
    1680:col('pick',v,[[5,2,{len:960}]]),
   }),
  },
  {
   id:'basic_arp',cat:'basic',tag:'基础',sym:'分解',name:'六弦全把位分解和弦（Em9）',
   tab:'E|0-- A|2-- D|4-- G|0-- B|0-- e|2',
   desc:'6 弦到 1 弦依次分解 Em9，检查六根弦的音色一致性。',
   build:v=>makeProj({bpm:108,len:3360},{
    0:col('pick',v,[[5,0],[0,2]]),
    480:col('pick',Math.round(v*.86),[[4,2]]),
    960:col('pick',Math.round(v*.84),[[3,4]]),
    1440:col('pick',Math.round(v*.88),[[2,0]]),
    1920:col('pick',Math.round(v*.92),[[1,0]]),
    2400:col('pick',Math.min(127,Math.round(v*1.0)),[[0,2]]),
   }),
  },
  {
   id:'basic_repluck',cat:'basic',tag:'基础',sym:'连拨',name:'同弦快速连拨（轮换采样）',
   tab:'e|--7-7-7-7-7-7-7-7--',
   desc:'1 弦十六分连续 8 次同音复拨，检查轮换采样与前音阻尼承接。',
   build:v=>makeProj({bpm:114,len:2880},{
    0:col('pick',Math.min(127,Math.round(v*1.04)),[[0,7,{len:240}]]),
    240:col('pick',Math.round(v*.82),[[0,7,{len:240}]]),
    480:col('pick',Math.round(v*.94),[[0,7,{len:240}]]),
    720:col('pick',Math.round(v*.80),[[0,7,{len:240}]]),
    960:col('pick',Math.min(127,Math.round(v*1.06)),[[0,7,{len:240}]]),
    1200:col('pick',Math.round(v*.84),[[0,7,{len:240}]]),
    1440:col('pick',Math.round(v*.96),[[0,7,{len:240}]]),
    1680:col('pick',v,[[0,7,{len:960}]]),
   }),
  },
  {
   id:'basic_nail_pad',cat:'basic',tag:'基础',sym:'指肚↔指甲',name:'触弦质感：指肚 vs 指甲',
   tab:'B|--3(指肚)-5(指肚) | 3(指甲)-5(指甲)',
   desc:'前两音 0% 指肚触弦，后两音 100% 指甲触弦，对比频谱变化。',
   build:v=>makeProj({bpm:104,len:3360},{
    0:col('pick',v,[[1,3,{nail:0,len:600}]]),
    600:col('pick',v,[[1,5,{nail:0,len:720}]]),
    1440:col('pick',v,[[1,3,{nail:100,len:600}]]),
    2040:col('pick',v,[[1,5,{nail:100,len:960}]]),
   }),
  },
  {
   id:'basic_buzz_levels',cat:'basic',tag:'基础',sym:'B 打品',name:'左手自然打品三档（干净→轻碰→突出）',
   tab:'E|--0(干净)--0(轻碰)--0(突出)--',
   desc:'6 弦空弦依次演示干净、轻碰、突出三档单音打品。',
   build:v=>makeProj({bpm:100,buzz:78,len:3360},{
    0:col('pick',v,[[5,0,{len:720}]]),
    960:col('pick',Math.min(127,Math.round(v*1.02)),[[5,0,{buzzMode:'light',len:720}]]),
    1920:col('pick',Math.min(127,Math.round(v*1.12)),[[5,0,{buzzMode:'grit',len:1200}]]),
   }),
  },

  // ========== 2. 泛音家族 (11) ==========
  {
   id:'harm_nh_6str',cat:'harm',tag:'泛音',sym:'N.H. 12',name:'自然泛音 12 品 · 全六弦逐弦巡礼',
   tab:'E|12◇ A|12◇ D|12◇ G|12◇ B|12◇ e|12◇',
   desc:'全六弦 12 品真实自然泛音依次发声，检查拨弦起音与木房尾韵。',
   build:v=>makeProj({bpm:112,len:3840},{
    0:col('pick',v,[[5,12,{harmonicType:1,pitch:52}]]),
    480:col('pick',v,[[4,12,{harmonicType:1,pitch:57}]]),
    960:col('pick',v,[[3,12,{harmonicType:1,pitch:62}]]),
    1440:col('pick',v,[[2,12,{harmonicType:1,pitch:67}]]),
    1920:col('pick',v,[[1,12,{harmonicType:1,pitch:71}]]),
    2400:col('pick',v,[[0,12,{harmonicType:1,pitch:76}]]),
   }),
  },
  {
   id:'harm_nh_7',cat:'harm',tag:'泛音',sym:'N.H. 7',name:'自然泛音 7 品（十二度 P3）',
   tab:'G|7◇-- B|7◇-- e|7◇--',
   desc:'7 品三次泛音，检查高频清晰度与自然衰减。',
   build:v=>makeProj({bpm:104,len:2880},{
    0:col('pick',v,[[2,7,{harmonicType:1,pitch:74}]]),
    720:col('pick',v,[[1,7,{harmonicType:1,pitch:78}]]),
    1440:col('pick',Math.min(127,Math.round(v*1.04)),[[0,7,{harmonicType:1,pitch:83}]]),
   }),
  },
  {
   id:'harm_nh_5',cat:'harm',tag:'泛音',sym:'N.H. 5',name:'自然泛音 5 品（双八度 P4）',
   tab:'D|5◇-- G|5◇-- B|5◇-- e|5◇--',
   desc:'5 品四次泛音，检查高把位泛音延音与自然衰减。',
   build:v=>makeProj({bpm:108,len:3360},{
    0:col('pick',v,[[3,5,{harmonicType:1,pitch:74}]]),
    600:col('pick',v,[[2,5,{harmonicType:1,pitch:79}]]),
    1200:col('pick',v,[[1,5,{harmonicType:1,pitch:83}]]),
    1800:col('pick',v,[[0,5,{harmonicType:1,pitch:88}]]),
   }),
  },
  {
   id:'harm_nh_chord',cat:'harm',tag:'泛音',sym:'N.H. 和弦',name:'自然泛音多弦和弦（开放定弦）',
   tab:'D|12◇ G|12◇ B|12◇ e|12◇',
   desc:'1–4 弦 12 品自然泛音同时发声，听多弦共振叠加。',
   build:v=>makeProj({bpm:102,tuning:[60,58,55,50,43,36],len:2880},{
    0:col('down',v,[
     [3,12,{harmonicType:1,pitch:62}],[2,12,{harmonicType:1,pitch:67}],
     [1,12,{harmonicType:1,pitch:70}],[0,12,{harmonicType:1,pitch:72}],
    ],{spread:.12}),
   }),
  },
  {
   id:'harm_ah_single',cat:'harm',tag:'泛音',sym:'A.H.',name:'人工泛音（单音按品高 12 品）',
   tab:'G|2(A.H.)-- B|3(A.H.)-- e|2(A.H.)--',
   desc:'左手按品、右手高 12 品轻触拨响人工泛音。',
   build:v=>makeProj({bpm:100,tuning:DROP_D,capo:2,len:3360},{
    0:col('pick',v,[[2,2,{harmonicType:2,pitch:71}]]),
    720:col('pick',v,[[1,3,{harmonicType:2,pitch:76}]]),
    1440:col('pick',v,[[0,2,{harmonicType:2,pitch:80}]]),
   }),
  },
  {
   id:'harm_ah_phrase',cat:'harm',tag:'泛音',sym:'A.H. 乐句',name:'人工泛音 + 实音交替（琴箱融合）',
   tab:'D|0-- G|2(AH)-- e|0-- B|3(AH)--',
   desc:'实音与人工泛音交替进行，检查音色与延音衔接。',
   build:v=>makeProj({bpm:104,tuning:DROP_D,capo:2,len:3360},{
    0:col('pick',v,[[5,0],[2,2,{harmonicType:2,pitch:71}]]),
    720:col('pick',Math.round(v*.90),[[1,0]]),
    1200:col('pick',v,[[4,0],[1,3,{harmonicType:2,pitch:76}]]),
    1920:col('pick',Math.round(v*.92),[[0,0]]),
    2400:col('pick',v,[[3,0],[0,2,{harmonicType:2,pitch:80}]]),
   }),
  },
  {
   id:'harm_taph_chord',cat:'harm',tag:'泛音',sym:'T.H. 12→19',name:'和弦拍泛音（6 弦 12 品 → 4 弦 19 品）',
   tab:'6-1弦: T12◇  →  4-1弦: T19◇',
   desc:'拍击 12 品与 19 品泛音，包含撞品瞬态、空弦共振与泛音回弹。',
   build:v=>makeProj({bpm:118,tuning:DROP_CS,len:2880},{
    0:col('pick',Math.min(127,Math.round(v*1.06)),[
     [5,12,{tapH:true,harmonicType:1,pitch:49}],[4,12,{tapH:true,harmonicType:1,pitch:56}],
     [3,12,{tapH:true,harmonicType:1,pitch:61}],[2,12,{tapH:true,harmonicType:1,pitch:66}],
     [1,12,{tapH:true,harmonicType:1,pitch:71}],[0,12,{tapH:true,harmonicType:1,pitch:76}],
    ],{tapH:true}),
    1200:col('pick',Math.min(127,Math.round(v*1.08)),[
     [3,19,{tapH:true,harmonicType:1,pitch:68}],[2,19,{tapH:true,harmonicType:1,pitch:73}],
     [1,19,{tapH:true,harmonicType:1,pitch:78}],[0,19,{tapH:true,harmonicType:1,pitch:83}],
    ],{tapH:true}),
   }),
  },
  {
   id:'harm_taph_bass',cat:'harm',tag:'泛音',sym:'T.H. + 低音',name:'拍泛音 + 按品低音同步（强力和弦式）',
   tab:'6-4弦:10品 | 3-1弦:T12◇→T19◇→全6弦T12◇',
   desc:'左手按强力和弦，右手连续拍击 12/19 品泛音，末拍全六弦 12 品收尾。',
   build:v=>makeProj({bpm:123,tuning:DROP_CS,len:3360},{
    0:col('pick',Math.min(127,Math.round(v*1.04)),[
     [5,10],[4,10],[3,10],
     [2,12,{tapH:true,harmonicType:1,pitch:66}],[1,12,{tapH:true,harmonicType:1,pitch:71}],[0,12,{tapH:true,harmonicType:1,pitch:76}],
    ],{tapH:true}),
    480:col('pick',Math.min(127,Math.round(v*1.06)),[
     [5,10],[4,10],[3,10],
     [2,19,{tapH:true,harmonicType:1,pitch:73}],[1,19,{tapH:true,harmonicType:1,pitch:78}],[0,19,{tapH:true,harmonicType:1,pitch:83}],
    ],{tapH:true}),
    960:col('pick',Math.min(127,Math.round(v*1.06)),[
     [5,10],[4,10],[3,10],
     [2,19,{tapH:true,harmonicType:1,pitch:73}],[1,19,{tapH:true,harmonicType:1,pitch:78}],[0,19,{tapH:true,harmonicType:1,pitch:83}],
    ],{tapH:true}),
    1560:col('pick',Math.min(127,Math.round(v*1.10)),[
     [5,12,{tapH:true,harmonicType:1,pitch:49}],[4,12,{tapH:true,harmonicType:1,pitch:56}],
     [3,12,{tapH:true,harmonicType:1,pitch:61}],[2,12,{tapH:true,harmonicType:1,pitch:66}],
     [1,12,{tapH:true,harmonicType:1,pitch:71}],[0,12,{tapH:true,harmonicType:1,pitch:76}],
    ],{tapH:true}),
   }),
  },
  {
   id:'harm_tapah',cat:'harm',tag:'泛音',sym:'T.A.H.',name:'拍人工泛音（抒情桥段式）',
   tab:'5-4弦:0/2 | 3-1弦:拍(0/2/0 +12◇)',
   desc:'左手按品，右手垂直拍击高 12 品位置，兼有拍板声与八度泛音。',
   build:v=>makeProj({bpm:114,tuning:DROP_D,capo:2,len:2880},{
    0:col('pick',Math.round(v*.95),[
     [4,0],[3,2],
     [2,0,{tapH:true,harmonicType:2,pitch:69}],
     [1,2,{tapH:true,harmonicType:2,pitch:75}],
     [0,0,{tapH:true,harmonicType:2,pitch:78}],
    ],{tapH:true}),
    960:col('pick',Math.round(v*.98),[
     [4,0],[3,2],
     [2,0,{tapH:true,harmonicType:2,pitch:69}],
     [1,2,{tapH:true,harmonicType:2,pitch:75}],
     [0,0,{tapH:true,harmonicType:2,pitch:78}],
    ],{tapH:true}),
   }),
  },
  {
   id:'harm_star_cascade',cat:'harm',tag:'泛音',sym:'N.H.+A.H.',name:'交替泛音乐句（N.H. + A.H.）',
   tab:'C G D G A D (Capo 2) | N.H.12◇ ↔ A.H.(+12◇)',
   desc:'自然泛音与人工泛音交替乐句，同弦衔接平稳。',
   build:v=>makeProj({bpm:84,tuning:[62,57,55,50,43,36],capo:2,len:4320},{
    0:col('pick',Math.round(v*.86),[[3,12,{harmonicType:1,pitch:64}]]),
    240:col('pick',Math.round(v*.88),[[2,12,{harmonicType:1,pitch:69}]]),
    480:col('pick',Math.round(v*.90),[[1,12,{harmonicType:1,pitch:71}]]),
    720:col('pick',Math.round(v*.92),[[5,0],[1,12,{harmonicType:1,pitch:71}]]),
    960:col('pick',Math.round(v*.90),[[1,2,{harmonicType:2,pitch:73}]]),
    1200:col('pick',Math.round(v*.84),[[4,0]]),
    1440:col('pick',Math.round(v*.94),[[0,12,{harmonicType:1,pitch:76}]]),
    1680:col('pick',Math.round(v*.90),[[2,12,{harmonicType:1,pitch:69}]]),
    1920:col('pick',Math.round(v*.90),[[5,2],[3,4,{harmonicType:2,pitch:68}]]),
    2400:col('pick',Math.round(v*.88),[[2,12,{harmonicType:1,pitch:69}]]),
    2880:col('pick',Math.round(v*.90),[[1,12,{harmonicType:1,pitch:71}]]),
    3360:col('pick',Math.round(v*.90),[[5,4],[2,12,{harmonicType:1,pitch:69}]]),
   }),
  },
  {
   id:'harm_roll',cat:'harm',tag:'泛音',sym:'Ras.◇',name:'六弦轮扫泛音（三指轮扫 5 品）',
   tab:'Ras.×3 5品泛音◇ → 开放和弦↓',
   desc:'三指轮扫 5 品自然泛音后接开放和弦，检查音色连贯度。',
   build:v=>makeProj({bpm:120,tuning:DROP_CS,len:2880},{
    0:col('down',v,[
     [5,5,{harmonicType:1,pitch:61}],[4,5,{harmonicType:1,pitch:68}],
     [3,5,{harmonicType:1,pitch:73}],[2,5,{harmonicType:1,pitch:78}],
     [1,5,{harmonicType:1,pitch:83}],[0,5,{harmonicType:1,pitch:88}],
    ],{roll:3}),
    1440:col('down',Math.round(v*.96),[[5,0],[4,0],[3,0],[2,0],[1,0],[0,0]]),
   }),
  },

  // ========== 3. 扫弦与轮扫 (7) ==========
  {
   id:'strum_down',cat:'strum',tag:'扫弦',sym:'↓ 下扫',name:'六弦饱满大下扫（G → Cadd9）',
   tab:'G(320033)↓  →  Cadd9(x32033)↓',
   desc:'完整 5–6 弦下扫，检查逐弦扫感与低高频平衡。',
   build:v=>makeProj({bpm:108,len:2880},{
    0:col('down',v,[[5,3],[4,2],[3,0],[2,0],[1,3],[0,3]]),
    1200:col('down',Math.min(127,Math.round(v*1.02)),[[4,3],[3,2],[2,0],[1,3],[0,3]]),
   }),
  },
  {
   id:'strum_up',cat:'strum',tag:'扫弦',sym:'↑ 上扫',name:'高音弦清亮上扫（↓ ↑ 交替）',
   tab:'G↓  G↑(1-4弦)  Em7↓  Em7↑',
   desc:'对比低到高下扫与高到低上扫的音色差异。',
   build:v=>makeProj({bpm:112,len:2880},{
    0:col('down',v,[[5,3],[4,2],[3,0],[2,0],[1,3],[0,3]]),
    720:col('up',Math.round(v*.86),[[3,0],[2,0],[1,3],[0,3]]),
    1200:col('down',v,[[5,0],[4,2],[3,2],[2,0],[1,3],[0,3]]),
    1920:col('up',Math.round(v*.88),[[3,2],[2,0],[1,3],[0,3]]),
   }),
  },
  {
   id:'strum_spread',cat:'strum',tag:'扫弦',sym:'慢扫',name:'慢速琶音扫弦（Spread 流水展开）',
   tab:'Cmaj7(x32000) 慢扫 180ms',
   desc:'180 ms 慢速依次扫过五根钢弦，听各弦独立延音与叠加。',
   build:v=>makeProj({bpm:96,len:2880},{
    0:col('down',v,[[4,3],[3,2],[2,0],[1,0],[0,0]],{spread:.18}),
   }),
  },
  {
   id:'strum_16th_run',cat:'strum',tag:'扫弦',sym:'连扫 16th',name:'连续十六分交替连扫（律动 + 首音重音）',
   tab:'↓ ↑ ↓ ↑ ↓ ↑ ↓ ↑ (16th)',
   desc:'十六分交替连扫，带拍头重音与自然力度起伏。',
   build:v=>makeProj({bpm:116,tuning:DROP_CS,len:2880},{
    0:col('down',v,[[5,0],[4,0],[3,0],[2,0],[1,0]]),
    240:col('up',Math.round(v*.84),[[3,0],[2,0],[1,0],[0,0]]),
    480:col('down',Math.round(v*.92),[[5,0],[4,0],[3,0],[2,0],[1,0]]),
    720:col('up',Math.round(v*.82),[[3,0],[2,0],[1,0],[0,0]]),
    960:col('down',Math.min(127,Math.round(v*1.04)),[[5,0],[4,0],[3,0],[2,0],[1,0]]),
    1200:col('up',Math.round(v*.84),[[3,0],[2,0],[1,0],[0,0]]),
    1440:col('down',Math.round(v*.94),[[5,0],[4,0],[3,0],[2,0],[1,0]]),
    1680:col('up',Math.round(v*.86),[[3,0],[2,0],[1,0],[0,0]]),
   }),
  },
  {
   id:'strum_roll2',cat:'strum',tag:'扫弦',sym:'Ras.×2',name:'二指小轮扫（Rasgueado × 2）',
   tab:'Em(022000) 小轮扫 ×2',
   desc:'两指快速交替掠弦后放响和弦，短促紧凑。',
   build:v=>makeProj({bpm:116,len:2400},{
    0:col('down',v,[[5,0],[4,2],[3,2],[2,0],[1,0],[0,0]],{roll:2}),
   }),
  },
  {
   id:'strum_roll3',cat:'strum',tag:'扫弦',sym:'Ras.×3',name:'三指小轮扫（Rasgueado × 3）',
   tab:'Em(022000) 小轮扫 ×3',
   desc:'三指依次掠弦接完整和弦，层次更密集。',
   build:v=>makeProj({bpm:116,len:2400},{
    0:col('down',Math.min(127,Math.round(v*1.04)),[[5,0],[4,2],[3,2],[2,0],[1,0],[0,0]],{roll:3}),
   }),
  },
  {
   id:'strum_vs_pick',cat:'strum',tag:'扫弦',sym:'动态平衡',name:'指弹接五弦大扫弦（动态衔接检验）',
   tab:'指弹旋律 → 5弦大扫↓ → 5弦大扫↓ → 指弹',
   desc:'指弹旋律接 5 弦下扫再回到指弹，检查动态与响度衔接。',
   build:v=>makeProj({bpm:114,tuning:DROP_D,capo:2,len:3360},{
    0:col('pick',v,[[4,0],[1,2]]),
    480:col('pick',Math.round(v*.92),[[0,0]]),
    960:col('down',v,[[4,0],[3,2],[2,2],[1,2],[0,0]]),
    1680:col('down',Math.round(v*.96),[[4,0],[3,2],[2,2],[1,2],[0,0]]),
    2400:col('pick',v,[[4,0],[0,2]]),
   }),
  },

  // ========== 4. 闷音与制音 (5) ==========
  {
   id:'mute_xx_groove',cat:'mute',tag:'闷音',sym:'×× 闷扫',name:'×× 十六分闷扫律动（CHUK-ka）',
   tab:'和弦↓  ××↓ ××↑  和弦↓  ××↓ ××↑',
   desc:'真实闷弦采样配合短促擦弦，构成十六分闷扫节奏。',
   build:v=>makeProj({bpm:123,tuning:DROP_CS,len:2880},{
    0:col('down',v,[[5,0],[4,0],[3,0],[2,0],[1,0]]),
    480:col('down',Math.round(v*.92),[[4,0,{dead:true}],[3,0,{dead:true}],[2,0,{dead:true}],[1,0,{dead:true}]]),
    720:col('up',Math.round(v*.84),[[3,0,{dead:true}],[2,0,{dead:true}],[1,0,{dead:true}],[0,0,{dead:true}]]),
    960:col('down',Math.min(127,Math.round(v*1.02)),[[5,0],[4,0],[3,0],[2,0],[1,0]]),
    1440:col('down',Math.round(v*.92),[[4,0,{dead:true}],[3,0,{dead:true}],[2,0,{dead:true}],[1,0,{dead:true}]]),
    1680:col('up',Math.round(v*.84),[[3,0,{dead:true}],[2,0,{dead:true}],[1,0,{dead:true}],[0,0,{dead:true}]]),
   }),
  },
  {
   id:'mute_light_return',cat:'mute',tag:'闷音',sym:'轻↑',name:'轻闷扫回程（returnStyle: light）',
   tab:'低音↓  轻↑(4-6弦)  低音↓  轻↑',
   desc:'回程轻扫制音，作为主节奏间的轻过渡。',
   build:v=>makeProj({bpm:118,tuning:DROP_CS,len:2400},{
    0:col('down',v,[[5,0],[4,0],[3,0]]),
    480:col('up',Math.round(v*.78),[[5,0,{dead:true}],[4,0,{dead:true}],[3,0,{dead:true}]],{returnStyle:'light'}),
    960:col('down',v,[[5,0],[4,0],[3,0]]),
    1440:col('up',Math.round(v*.78),[[5,0,{dead:true}],[4,0,{dead:true}],[3,0,{dead:true}]],{returnStyle:'light'}),
   }),
  },
  {
   id:'mute_single_dead',cat:'mute',tag:'闷音',sym:'× 单弦',name:'单弦 × 制音切分点缀',
   tab:'E|0-- × --0-- × --2--',
   desc:'左手轻触单弦消音，用于低音切分点缀。',
   build:v=>makeProj({bpm:116,tuning:DROP_D,len:2400},{
    0:col('pick',v,[[5,0,{len:480}]]),
    480:col('pick',Math.round(v*.92),[[5,0,{dead:true}]]),
    960:col('pick',v,[[5,0,{len:480}]]),
    1440:col('pick',Math.round(v*.92),[[4,0,{dead:true}]]),
    1920:col('pick',v,[[5,2,{len:480}]]),
   }),
  },
  {
   id:'mute_pm_light',cat:'mute',tag:'闷音',sym:'P.M. 轻压',name:'有音高护弦闷音（轻压 · 饱满低音）',
   tab:'D/A/E: 0-0-2-3 (护弦 30%)',
   desc:'掌缘轻压琴桥（30%），保留较长低音共鸣与音高。',
   build:v=>makeProj({bpm:114,tuning:DROP_D,mutePressure:30,len:2400},{
    0:col('mute',v,[[5,0],[4,0]]),
    480:col('mute',Math.round(v*.92),[[5,0],[3,0]]),
    960:col('mute',v,[[5,2],[4,2]]),
    1440:col('mute',Math.round(v*.96),[[5,3],[4,3]]),
   }),
  },
  {
   id:'mute_pm_tight',cat:'mute',tag:'闷音',sym:'P.M. 紧压',name:'有音高护弦闷音（紧压 · 短促颗粒）',
   tab:'D/A/E: 0-0-2-3 (护弦 82%)',
   desc:'掌缘紧压琴桥（82%），尾音短促紧凑，对比轻压护弦。',
   build:v=>makeProj({bpm:118,tuning:DROP_D,mutePressure:82,len:2400},{
    0:col('mute',Math.min(127,Math.round(v*1.04)),[[5,0],[4,0]]),
    480:col('mute',v,[[5,0],[3,0]]),
    960:col('mute',Math.min(127,Math.round(v*1.04)),[[5,2],[4,2]]),
    1440:col('mute',v,[[5,3],[4,3]]),
   }),
  },

  // ========== 5. 拍弦与打击 (9) ==========
  {
   id:'slap_rht_single',cat:'slap',tag:'拍弦',sym:'RHT 单弦',name:'单指竖拍单弦高品 + 滑出（12 品）',
   tab:'C#|--12(RHT)↘--',
   desc:'单指垂直拍响 6 弦 12 品并顺势下行滑出。',
   build:v=>makeProj({bpm:123,tuning:DROP_CS,len:2400},{
    0:col('pick',Math.min(127,Math.round(v*1.06)),[[5,12,{slide:-7,exit:true,len:480}]],{rightTap:true}),
    960:col('pick',v,[[5,0],[4,0],[3,0]],{rightTap:true}),
   }),
  },
  {
   id:'slap_rht_open',cat:'slap',tag:'拍弦',sym:'RHT 开放',name:'单指竖拍开放低音（4–6 弦开放拍响）',
   tab:'6-4弦: 0(RHT) → 5弦7品+6弦0品(RHT)',
   desc:'单指垂直拍响 Drop C♯2 开放低音弦，带撞品瞬态与泛音。',
   build:v=>makeProj({bpm:120,tuning:DROP_CS,len:2880},{
    0:col('pick',Math.min(127,Math.round(v*1.06)),[[5,0],[4,0],[3,0]],{rightTap:true}),
    960:col('pick',Math.min(127,Math.round(v*1.06)),[[5,0],[4,7]],{rightTap:true}),
    1920:col('pick',Math.min(127,Math.round(v*1.08)),[[5,0],[4,0],[3,0]],{rightTap:true}),
   }),
  },
  {
   id:'slap_rht_chord',cat:'slap',tag:'拍弦',sym:'RHT 和弦',name:'竖拍多弦开放和弦（全把位竖拍响）',
   tab:'6-1弦: 0-0-0-0-0-0 (RHT)',
   desc:'垂直拍响整组开放和弦，对比常规扫弦的起音差异。',
   build:v=>makeProj({bpm:114,tuning:DROP_CS,len:2400},{
    0:col('pick',Math.min(127,Math.round(v*1.05)),[[5,0],[4,0],[3,0],[2,0],[1,0],[0,0]],{rightTap:true}),
    1200:col('pick',Math.min(127,Math.round(v*1.05)),[[4,0],[3,0],[2,0],[1,0],[0,0]],{rightTap:true}),
   }),
  },
  {
   id:'slap_board',cat:'slap',tag:'拍弦',sym:'指板拍',name:'指板拍（Board Slap · 拍指板与面板并止弦）',
   tab:'开放↓ → [×]指板拍 → 开放↓ → [×]指板拍',
   desc:'平掌同时拍击指板末端与面板并立即止弦，兼有低频箱体声与撞品声。',
   build:v=>makeProj({bpm:123,tuning:DROP_CS,len:2400},{
    0:col('down',Math.round(v*.94),[[5,0],[4,0],[3,0]]),
    480:col('pick',v,[[5,0,{dead:true}],[4,0,{dead:true}],[3,0,{dead:true}]],{slap:true,boardSlap:true}),
    960:col('down',Math.round(v*.94),[[5,0],[4,0],[3,0]]),
    1440:col('pick',v,[[5,0,{dead:true}],[4,0,{dead:true}],[3,0,{dead:true}]],{slap:true,boardSlap:true}),
   }),
  },
  {
   id:'slap_dead_6',cat:'slap',tag:'拍弦',sym:'六弦拍止',name:'六弦拍止弦（Slap Mute 全拍闷停）',
   tab:'六弦大扫↓ → 六弦全拍止弦',
   desc:'垂直拍击全部六根弦并瞬间止音。',
   build:v=>makeProj({bpm:120,tuning:DROP_CS,len:2400},{
    0:col('down',Math.round(v*.96),[[5,0],[4,0],[3,0],[2,0],[1,0],[0,0]]),
    720:col('pick',Math.min(127,Math.round(v*1.05)),[
     [5,0,{dead:true}],[4,0,{dead:true}],[3,0,{dead:true}],
     [2,0,{dead:true}],[1,0,{dead:true}],[0,0,{dead:true}],
    ],{slap:true}),
   }),
  },
  {
   id:'slap_dead_bass',cat:'slap',tag:'拍弦',sym:'低音拍止',name:'低音双弦拍止弦（切分拍止）',
   tab:'RHT开放 → 5-6弦拍止 → RHT按品',
   desc:'竖拍实音与低音双弦拍止弦交替，用于强切分段落。',
   build:v=>makeProj({bpm:123,tuning:DROP_CS,len:2400},{
    0:col('pick',v,[[5,0],[4,0],[3,0]],{rightTap:true}),
    480:col('pick',Math.min(127,Math.round(v*1.02)),[[5,0,{dead:true}],[4,0,{dead:true}]],{slap:true}),
    960:col('pick',v,[[5,0],[4,7]],{rightTap:true}),
   }),
  },
  {
   id:'slap_ta_solo',cat:'slap',tag:'拍弦',sym:'TA 独立',name:'Thumb Attack · 拇指独立击六弦',
   tab:'D|--×(TA)-- ×(TA)--',
   desc:'拇指侧面击打六弦撞品后弹起，兼具低频箱体冲击与碰品声。',
   build:v=>makeProj({bpm:114,tuning:DROP_D,capo:2,len:2400},{
    0:col('pick',v,[[5,0,{dead:true}]],{thumb:true}),
    720:col('pick',Math.min(127,Math.round(v*1.06)),[[5,0,{dead:true}]],{thumb:true}),
   }),
  },
  {
   id:'slap_ta_melody',cat:'slap',tag:'拍弦',sym:'TA + 旋律',name:'Thumb Attack + 高音同步跟拨',
   tab:'6弦TA + 1-3弦旋律跟拨',
   desc:'拇指击六弦同时食中指拨响高音旋律。',
   build:v=>makeProj({bpm:114,tuning:DROP_D,capo:2,len:2880},{
    0:col('pick',v,[[5,0,{dead:true}],[2,0],[1,2],[0,0]],{thumb:true}),
    480:col('pick',Math.round(v*.92),[[1,0],[0,2]]),
    960:col('pick',v,[[5,0,{dead:true}],[2,2],[1,3],[0,2]],{thumb:true}),
    1440:col('pick',Math.round(v*.94),[[0,4]]),
   }),
  },
  {
   id:'slap_am_pair',cat:'slap',tag:'拍弦',sym:'AM / AM↓',name:'AM 技巧对比（AM 同击 → AM 下扫 ↓）',
   tab:'AM同击 → AM下扫↓ → AM制音扫',
   desc:'指甲击弦配合掌根敲箱，依次对比 AM 同击、AM 下扫与制音扫。',
   build:v=>makeProj({bpm:123,tuning:DROP_CS,len:2880},{
    0:col('pick',Math.min(127,Math.round(v*1.05)),[[5,0],[4,0],[3,0],[2,0],[1,0]],{am:true}),
    960:col('down',Math.min(127,Math.round(v*1.08)),[[5,0],[4,0],[3,0],[2,0],[1,0],[0,0]],{am:true}),
    1920:col('down',Math.round(v*.96),[[4,0,{dead:true}],[3,0,{dead:true}],[2,0,{dead:true}],[1,0,{dead:true}]],{am:true}),
   }),
  },

  // ========== 6. 连奏与表情 (8) ==========
  {
   id:'leg_hammer',cat:'legato',tag:'连奏',sym:'H 击弦',name:'左手击弦（Hammer-on 连续上行）',
   tab:'B|--0 H 2 H 3--',
   desc:'单次拨弦后左手连续击弦上行，延续原弦振动。',
   build:v=>makeProj({bpm:108,len:2400},{
    0:col('pick',v,[[1,0,{len:480}]]),
    480:col('pick',Math.round(v*.92),[[1,2,{link:'hammer',len:480}]]),
    960:col('pick',Math.round(v*.90),[[1,3,{link:'hammer',len:1200}]]),
   }),
  },
  {
   id:'leg_pull',cat:'legato',tag:'连奏',sym:'P 勾弦',name:'左手勾弦（Pull-off 连续下行）',
   tab:'e|--5 P 3 P 0--',
   desc:'按品拨响后左手依次勾弦下行。',
   build:v=>makeProj({bpm:108,len:2400},{
    0:col('pick',v,[[0,5,{len:480}]]),
    480:col('pick',Math.round(v*.90),[[0,3,{link:'pull',len:480}]]),
    960:col('pick',Math.round(v*.88),[[0,0,{link:'pull',len:1200}]]),
   }),
  },
  {
   id:'leg_trill',cat:'legato',tag:'连奏',sym:'H-P 颤音',name:'快速击勾连奏（H-P-H-P）',
   tab:'e|--2 H 3 P 2 H 3 P 2--',
   desc:'十六分同弦快速击勾交替，检查连奏衔接。',
   build:v=>makeProj({bpm:112,len:2400},{
    0:col('pick',v,[[0,2,{len:240}]]),
    240:col('pick',Math.round(v*.90),[[0,3,{link:'hammer',len:240}]]),
    480:col('pick',Math.round(v*.88),[[0,2,{link:'pull',len:240}]]),
    720:col('pick',Math.round(v*.88),[[0,3,{link:'hammer',len:240}]]),
    960:col('pick',Math.round(v*.86),[[0,2,{link:'pull',len:1200}]]),
   }),
  },
  {
   id:'leg_slide',cat:'legato',tag:'连奏',sym:'S 连滑',name:'连滑音（Legato Slide 上滑 & 下滑）',
   tab:'G|--2 / 7 \\ 4-- (一拨到底)',
   desc:'单次拨弦跨品连滑，含缠弦指腹摩擦细节。',
   build:v=>makeProj({bpm:104,len:2880},{
    0:col('pick',v,[[2,2,{slide:5,slideLegato:true,len:720}]]),
    720:col('pick',Math.round(v*.92),[[2,7,{glideIn:true,slide:-3,slideLegato:true,len:720}]]),
    1440:col('pick',Math.round(v*.88),[[2,4,{glideIn:true,len:1200}]]),
   }),
  },
  {
   id:'leg_shift_slide',cat:'legato',tag:'连奏',sym:'S· 重拨',name:'滑到重拨（Shift Slide）',
   tab:'B|--3 / 7(重拨)--',
   desc:'滑至目标品后右手再次拨响落点。',
   build:v=>makeProj({bpm:104,len:2400},{
    0:col('pick',v,[[1,3,{slide:4,slideLegato:false,len:720}]]),
    720:col('pick',Math.min(127,Math.round(v*1.04)),[[1,7,{len:1440}]]),
   }),
  },
  {
   id:'leg_entry',cat:'legato',tag:'连奏',sym:'↗ ↘ 滑入',name:'起音装饰滑入（低 2 品 ↗ / 高 2 品 ↘）',
   tab:'B|--↗5----  ↘7----',
   desc:'从低 2 品或高 2 品快速装饰滑入目标音。',
   build:v=>makeProj({bpm:104,len:2880},{
    0:col('pick',v,[[1,5,{entry:-2,len:960}]]),
    1200:col('pick',v,[[1,7,{entry:2,len:1200}]]),
   }),
  },
  {
   id:'leg_exit',cat:'legato',tag:'连奏',sym:'滑出收尾',name:'收尾滑出（↗ 高音滑出 / ↘ 低音滑出）',
   tab:'G|--7↗----  D|--9↘----',
   desc:'音符末尾沿指板顺势向上或向下滑出收音。',
   build:v=>makeProj({bpm:106,len:2880},{
    0:col('pick',v,[[2,7,{slide:4,exit:true,len:720}]]),
    1200:col('pick',v,[[3,9,{slide:-5,exit:true,len:720}]]),
   }),
  },
  {
   id:'leg_vibrato',cat:'legato',tag:'连奏',sym:'∿ 揉弦',name:'自然揉弦（Vibrato）+ 跨弦共鸣',
   tab:'E|0---  e|7∿∿∿---',
   desc:'6 弦空弦延音托底，1 弦 7 品加周期性左手揉弦。',
   build:v=>makeProj({bpm:96,len:3360},{
    0:col('pick',v,[[5,0],[0,7,{vib:true,len:2880}]]),
   }),
  },
 ]

 // Raw acoustic sample families embedded inside `bank`
 const RAW_GROUPS=[
  {id:'slap',label:'拍弦撞品 slap',enLabel:'Slap Transient (slap)',short:'撞品瞬态',enShort:'Slap Take',desc:'钢弦垂直撞击镍品丝的金属瞬态样本',enDesc:'Metallic transient samples of steel strings striking nickel frets',match:k=>/^slap\d+$/.test(k)},
  {id:'tap',label:'指板拍击 tap',enLabel:'Fretboard Tap (tap)',short:'指板拍击',enShort:'Tap Take',desc:'指腹/指尖敲击木质指板样本',enDesc:'Finger-pad and fingertip strikes on the wooden fretboard',match:k=>/^tap\d+$/.test(k)},
  {id:'wood',label:'木质敲击 wood',enLabel:'Wood Knock (wood)',short:'木腔敲击',enShort:'Wood Take',desc:'琴颈/指板低中频木腔敲击样本',enDesc:'Low-mid wooden body and neck knock samples',match:k=>/^wood\d+$/.test(k)},
  {id:'body',label:'琴箱共鸣 body',enLabel:'Body Resonance (body)',short:'箱体共鸣',enShort:'Body Take',desc:'16 条面板低频箱体共鸣样本',enDesc:'16 low-frequency acoustic soundboard body resonance takes',match:k=>/^body\d+$/.test(k)},
  {id:'brush',label:'下扫擦弦 brush',enLabel:'Down Brush (brush)',short:'下扫擦弦',enShort:'Brush Take',desc:'8 条右手下掠钢弦摩擦样本',enDesc:'8 right-hand downward steel-string brush takes',match:k=>/^brush\d+$/.test(k)},
  {id:'back',label:'上回擦弦 back',enLabel:'Up Return (back)',short:'回程擦弦',enShort:'Return Take',desc:'6 条右手回程上掠擦弦样本',enDesc:'6 right-hand upward return brush takes',match:k=>/^back\d+$/.test(k)},
  {id:'scrape',label:'缠弦摩擦 scrape',enLabel:'Wound Scrape (scrape)',short:'缠弦摩擦',enShort:'Scrape Take',desc:'4 条指腹滑过缠弦摩擦样本',enDesc:'4 finger-slide wound-string squeak takes',match:k=>/^scrape\d+$/.test(k)},
  {id:'rh',label:'实录泛音 rh',enLabel:'Real Harmonics (rh)',short:'实录泛音',enShort:'Harmonic',desc:'实录原声钢弦泛音（AG-PT-set）：全六弦 × 2/3/4 次泛音 × 3 力度（54 条）',enDesc:'Real acoustic steel harmonics (AG-PT-set): 6 strings × partials 2/3/4 × 3 velocities (54 takes)',match:k=>/^rh_\d+_\d+_\d+$/.test(k)},
  {id:'bo',label:'原生 7 层低音 bo',enLabel:'7-Layer Bass (bo)',short:'原生低音',enShort:'Native Bass',desc:'6 弦空弦 C2(36) 至 E2(40) × 7 力度层（35 条）',enDesc:'6th-string native open bass C2(36)–E2(40) × 7 velocity layers (35 takes)',match:k=>/^bo_\d+_\d+$/.test(k)},
  {id:'mh',label:'原声击弦起音 mh',enLabel:'Hammer-On Attack (mh)',short:'击弦起音',enShort:'Hammer-On',desc:'18 条真实左手击弦瞬态样本',enDesc:'18 real acoustic left-hand hammer-on attack takes',match:k=>/^mh_\d+$/.test(k)},
  {id:'mu',label:'真实闷弦 mu（代表）',enLabel:'Real Mutes (mu)',short:'真实闷弦',enShort:'Muted',desc:'全六弦空弦与 5 品三力度真实闷弦样本（36 条代表）',enDesc:'Real muted steel samples: all 6 strings open & fret 5 × 3 velocities (36 samples)',match:k=>/^mu_[0-5]_(0|5)_[123]$/.test(k)},
  {id:'steel',label:'六弦钢弦（代表）',enLabel:'6-String Steel (sample)',short:'原声钢弦',enShort:'Steel Note',desc:'全六弦空弦 / 5 品 / 12 品三力度（红标为已隔离样本）',enDesc:'All 6 strings open / fret 5 / fret 12 × 3 velocities (red badge = quarantined)',match:k=>/^[0-5]_(0|5|12)_[123]$/.test(k)},
 ]

 const state={
  tab:'tech',       // 'tech' | 'matrix' | 'raw'
  cat:'all',
  query:'',
  vel:86,
  room:project?.room??toneDefaults.room,
  resonate:true,
  hitForce:82,
  rawGroup:'slap',
  rawUseRoom:false,
  loopId:null,
  seqToken:0,
  activeCardId:null,
  cardTimer:null,
 }

 function stopAll(clearLoop=true){
  state.seqToken++
  clearTimeout(state.cardTimer)
  if(clearLoop)state.loopId=null
  state.activeCardId=null
  document.querySelectorAll('#showcaseView .playing').forEach(el=>el.classList.remove('playing'))
  document.querySelectorAll('#showcaseView .looping').forEach(el=>el.classList.remove('looping'))
  const en=isEn()
  const pa=$('scPlayAll')
  if(pa){pa.textContent=en?'Play All':'依次连播';pa.classList.remove('on')}
  const now=$('scNow')
  if(now)now.textContent=en?'Ready · Click any item to audition':'就绪 · 点击任意项目试听'
  halt()
 }

 function setNow(text,meta=''){
  const n=$('scNow'),m=$('scMeta')
  if(n)n.textContent=text
  if(m)m.textContent=meta
 }

 async function renderAndPlayProject(p,cardSelector,label,myToken){
  clearTimeout(state.cardTimer)
  if(running)halt()
  context()
  if(typeof syncPreviewBus==='function')syncPreviewBus(p)
  if(preview?.updateTone)preview.updateTone(p,audio.currentTime)
  const tmMini=timing(p)
  const rawNotes=performanceNotes(p,tmMini)
  const ev=firstStringEngine.arrange(p,rawNotes)
  const tok=++previewSerial
  try{
   const buffers=await Promise.all(ev.map(eventAudio))
   if(tok!==previewSerial||myToken!==state.seqToken)return 0
   for(const n of active)n.stop()
   active=[]
   const base=audio.currentTime+.015
   let maxEnd=0
   const ids=new Set()
   ev.forEach((e,i)=>{
    playVoice(e,buffers[i],base)
    if(!e.fx?.model){
     maxEnd=Math.max(maxEnd,e.end)
     if(typeof e.id==='string'&&ids.size<7)ids.add(e.id)
    }
   })
   document.querySelectorAll('#showcaseView .playing').forEach(el=>el.classList.remove('playing'))
   const el=cardSelector?document.querySelector(cardSelector):null
   if(el)el.classList.add('playing')
   const en=isEn()
   const nonModel=ev.filter(e=>!e.fx?.model).length
   setNow(
    en?`Auditioning: ${label} (Acoustic Steel · Vel ${state.vel})`:`正在试听：${label}（原声钢弦 · 力度 ${state.vel}）`,
    en?`${nonModel} voice event(s) · Samples: ${[...ids].join(', ')||'Synth'}`:`触发 ${nonModel} 个声音事件 · 样本：${[...ids].join(', ')||'合成'}`
   )
   const waitMs=Math.max(700,Math.min(3400,Math.round((maxEnd+.38)*1000)))
   state.cardTimer=setTimeout(()=>{
    if(state.seqToken===myToken){
     el?.classList.remove('playing')
    }
   },waitMs)
   return waitMs
  }catch(e){
   notify('试听失败：'+e.message)
   return 0
  }
 }

 async function playTechnique(item){
  const en=isEn()
  const seq=++state.seqToken
  state.loopId=null
  document.querySelectorAll('#showcaseView .looping').forEach(el=>el.classList.remove('looping'))
  const pa=$('scPlayAll');if(pa){pa.textContent=en?'Play All':'依次连播';pa.classList.remove('on')}
  const p=item.build(state.vel)
  const label=en&&TECH_EN[item.id]?TECH_EN[item.id].name:item.name
  await renderAndPlayProject(p,`.scCard[data-id="${item.id}"]`,label,seq)
 }

 async function toggleLoopTechnique(item){
  if(state.loopId===item.id){stopAll(true);return}
  const en=isEn()
  const seq=++state.seqToken
  state.loopId=item.id
  const pa=$('scPlayAll');if(pa){pa.textContent=en?'Play All':'依次连播';pa.classList.remove('on')}
  document.querySelectorAll('#showcaseView .looping').forEach(el=>el.classList.remove('looping'))
  const card=document.querySelector(`.scCard[data-id="${item.id}"]`)
  card?.classList.add('looping')
  const label=en&&TECH_EN[item.id]?TECH_EN[item.id].name:item.name
  while(state.seqToken===seq&&state.loopId===item.id&&document.body.classList.contains('showcasing')){
   const p=item.build(state.vel)
   const w=await renderAndPlayProject(p,`.scCard[data-id="${item.id}"]`,en?`[Loop] ${label}`:`[循环] ${label}`,seq)
   if(state.seqToken!==seq||!w)break
   await new Promise(r=>setTimeout(r,w+200))
  }
  card?.classList.remove('looping')
 }

 async function playBodyStrike(kind,spot,hand,label,sel){
  const seq=++state.seqToken
  state.loopId=null
  const v=state.hitForce
  const hits=kind==='pm'?[[0,v,'pm',2,0],[720,Math.round(v*.92),'pm',2,0]]:
   kind==='slap'?[[0,v,'slap',3,1],[720,Math.round(v*.94),'slap',3,1]]:
   [[0,v,'body',spot,hand],[720,Math.round(v*.92),'body',spot,hand]]
  const p=makeProj({bpm:118,len:1920},{},hits)
  await renderAndPlayProject(p,sel,label,seq)
 }

 async function playRawSample(id,seqOverride=null){
  const seq=seqOverride!=null?seqOverride:++state.seqToken
  if(seqOverride==null)state.loopId=null
  clearTimeout(state.cardTimer)
  if(running)halt()
  context()
  if(typeof syncPreviewBus==='function')syncPreviewBus({...project,room:state.rawUseRoom?state.room:0})
  try{
   const buf=await decode(id)
   if(state.seqToken!==seq)return 0
   for(const n of active)n.stop()
   active=[]
   const src=audio.createBufferSource(),g=audio.createGain()
   src.buffer=buf
   g.gain.value=.92
   src.connect(g)
   if(state.rawUseRoom&&preview?.input)g.connect(preview.input)
   else g.connect(audio.destination)
   const now=audio.currentTime+.01
   src.start(now)
   active.push({stop:()=>{try{g.gain.setTargetAtTime(0,audio.currentTime,.006);src.stop(audio.currentTime+.03)}catch{}},end:now+buf.duration+.1,s:6})
   document.querySelectorAll('#showcaseView .playing').forEach(el=>el.classList.remove('playing'))
   const el=document.querySelector(`.scRawChip[data-raw="${id}"]`)
   el?.classList.add('playing')
   const en=isEn()
   const rec=bank[id]
   const quar=typeof WOOD228_QUARANTINED!=='undefined'&&WOOD228_QUARANTINED.has(id)
   const rmsVal=Array.isArray(rec)?Number(rec[2]||0):0
   const parts=en
    ?[
      `Dur ${Math.round(buf.duration*1000)} ms`,
      ...(Array.isArray(rec)&&rec[0]?[`Onset ${rec[0]} ms`]:[]),
      ...(rmsVal>0?[`RMS ${rmsVal.toFixed(4)}`]:[]),
      ...(Array.isArray(rec)&&rec[3]?[`Detune ${rec[3]} cent`]:[]),
      ...(quar?['[2.28 Quarantined]']:[])
     ]
    :[
      `时长 ${Math.round(buf.duration*1000)} ms`,
      ...(Array.isArray(rec)&&rec[0]?[`起音 ${rec[0]} ms`]:[]),
      ...(rmsVal>0?[`RMS ${rmsVal.toFixed(4)}`]:[]),
      ...(Array.isArray(rec)&&rec[3]?[`音偏 ${rec[3]} cent`]:[]),
      ...(quar?['[2.28 已隔离异常样本]']:[])
     ]
   const info=parts.join(' · ')
   setNow(
    en?`Raw Sample: ${id} (${state.rawUseRoom?'With Room IR':'Raw Dry'})`:`底层样本：${id}（${state.rawUseRoom?'加木房混响':'原始干声'}）`,
    info
   )
   const waitMs=Math.max(420,Math.min(2600,Math.round((buf.duration+.15)*1000)))
   state.cardTimer=setTimeout(()=>{if(state.seqToken===seq)el?.classList.remove('playing')},waitMs)
   return waitMs
  }catch(e){
   notify('无法解码样本 '+id+'：'+e.message)
   return 0
  }
 }

 function filteredTechniques(){
  const q=state.query.trim().toLowerCase()
  return TECHNIQUES.filter(it=>{
   if(state.cat!=='all'&&it.cat!==state.cat)return false
   if(!q)return true
   const enRec=TECH_EN[it.id]
   const hay=(it.name+' '+it.sym+' '+it.tag+' '+it.desc+' '+it.tab+' '+it.id+(enRec?' '+enRec.name+' '+enRec.sym+' '+enRec.desc:'')).toLowerCase()
   return hay.includes(q)
  })
 }

 function renderTechView(){
  const cats=$('scCatList'),grid=$('scGrid'),countEl=$('scTechCount')
  if(!cats||!grid)return
  const en=isEn()
  cats.innerHTML=''
  for(const c of TECH_CATS){
   const cnt=c.id==='all'?TECHNIQUES.length:TECHNIQUES.filter(x=>x.cat===c.id).length
   const b=document.createElement('button')
   b.type='button'
   b.className=state.cat===c.id?'on':''
   b.innerHTML=`<span>${en?c.enLabel:c.label}</span><em class="mono">${cnt}</em>`
   b.onclick=()=>{state.cat=c.id;renderTechView()}
   cats.appendChild(b)
  }
  const list=filteredTechniques()
  if(countEl)countEl.textContent=en?`Showing ${list.length} / ${TECHNIQUES.length} techniques`:`显示 ${list.length} / ${TECHNIQUES.length} 项技巧`
  grid.innerHTML=''
  if(!list.length){
   grid.innerHTML=`<div class="scEmpty">${en?'No matching techniques — try clearing the search or switching category.':'没有匹配的技巧，试试清空搜索词或切换分类。'}</div>`
   return
  }
  for(const item of list){
   const enRec=en?TECH_EN[item.id]:null
   const tag=en?(TAG_EN[item.tag]||item.tag):item.tag
   const sym=enRec?enRec.sym:item.sym
   const name=enRec?enRec.name:item.name
   const desc=enRec?enRec.desc:item.desc
   const card=document.createElement('article')
   card.className='scCard'+(state.loopId===item.id?' looping':'')
   card.dataset.id=item.id
   card.innerHTML=`
    <div class="scTop"><span class="scTag">${tag}</span><span class="scSym mono">${sym}</span></div>
    <strong>${name}</strong>
    <pre class="scTab mono">${localizeTab(item.tab)}</pre>
    <p>${desc}</p>
    <div class="scAct">
     <button type="button" class="scBtnPlay">${en?'▶ Audition':'▶ 试听'}</button>
     <button type="button" class="scBtnLoop" title="${en?'Loop this technique':'循环试听该技巧'}">${en?'↻ Loop':'↻ 循环'}</button>
    </div>`
   card.onclick=e=>{
    if(e.target.closest('.scBtnLoop'))toggleLoopTechnique(item)
    else playTechnique(item)
   }
   grid.appendChild(card)
  }
 }

 function renderMatrixView(){
  const host=$('scMatrixBody')
  if(!host)return
  const en=isEn()
  const hitEn=window.GENMU_STRIKE_EN
  const spotName=i=>en&&hitEn?hitEn.spots[i].name:spots[i].name
  const spotDesc=i=>en&&hitEn?hitEn.spots[i].desc:spots[i].desc
  const handName=i=>en&&hitEn?hitEn.hands[i].name:hands[i].name
  host.innerHTML=''
  // Special percussion cards (PM & Slap)
  const sp=document.createElement('div')
  sp.className='scSpecRow'
  sp.innerHTML=`
   <button type="button" class="scSpecCard" data-spec="pm">
    <div class="scTop"><span class="scTag">${en?'Kick Drum':'专用底鼓'}</span><span class="scSym mono">PM</span></div>
    <strong>${en?'PM Palm Kick Above Soundhole':'PM 掌根敲音孔上方'}</strong>
    <small>${en?'Palm heel strike above the soundhole simulating acoustic kick; scaled by the PM Palm Kick control':'掌根敲击音孔上方模拟低频底鼓，受右侧「PM 底鼓」比例控制'}</small>
   </button>
   <button type="button" class="scSpecCard" data-spec="slap">
    <div class="scTop"><span class="scTag">${en?'String Slap':'敲击拍弦'}</span><span class="scSym mono">SLAP</span></div>
    <strong>${en?'Body Perc · String Slap (×)':'琴箱轨 · 拍弦敲击（×）'}</strong>
    <small>${en?'Percussive string-slap notation with crisp steel fret-wire transient':'拍箱轨拍弦记号，带钢弦撞品瞬态'}</small>
   </button>`
  sp.querySelector('[data-spec="pm"]').onclick=()=>playBodyStrike('pm',2,0,en?'PM Palm Kick Above Soundhole':'PM 掌根敲音孔上方','[data-spec="pm"]')
  sp.querySelector('[data-spec="slap"]').onclick=()=>playBodyStrike('slap',3,1,en?'Body Perc · String Slap':'琴箱轨 · 拍弦敲击','[data-spec="slap"]')
  host.appendChild(sp)

  // 5 spots x 5 hand surfaces interactive matrix
  const tbl=document.createElement('div')
  tbl.className='scMatTable'
  let html=`<div class="scMatCorner">${en?'Position \\ Surface':'击打位置 \\ 接触部位'}</div>`
  for(let hi=0;hi<hands.length;hi++)html+=`<div class="scMatCol">${handName(hi)}</div>`
  spots.forEach((s,si)=>{
   html+=`<div class="scMatRowHead"><strong>${spotName(si)}</strong><small>${spotDesc(si)}</small></div>`
   hands.forEach((h,hi)=>{
    html+=`<button type="button" class="scMatCell" data-spot="${si}" data-hand="${hi}"><span>${spotName(si)}</span><small>${handName(hi)}</small></button>`
   })
  })
  tbl.innerHTML=html
  tbl.onclick=e=>{
   const btn=e.target.closest('.scMatCell')
   if(!btn)return
   const si=+btn.dataset.spot,hi=+btn.dataset.hand
   playBodyStrike('body',si,hi,en?`Body Hit: ${spotName(si)} × ${handName(hi)}`:`琴箱敲击：${spots[si].name} × ${hands[hi].name}`,`.scMatCell[data-spot="${si}"][data-hand="${hi}"]`)
  }
  host.appendChild(tbl)
 }

 function renderRawView(){
  const tabs=$('scRawTabs'),grid=$('scRawGrid'),desc=$('scRawDesc')
  if(!tabs||!grid)return
  const en=isEn()
  const allKeys=Object.keys(bank)
  tabs.innerHTML=''
  let curGroup=RAW_GROUPS.find(g=>g.id===state.rawGroup)||RAW_GROUPS[0]
  for(const g of RAW_GROUPS){
   const cnt=allKeys.filter(g.match).length
   const b=document.createElement('button')
   b.type='button'
   b.className=g.id===curGroup.id?'on':''
   b.textContent=`${en?g.enLabel:g.label} (${cnt})`
   b.onclick=()=>{state.rawGroup=g.id;renderRawView()}
   tabs.appendChild(b)
  }
  if(desc)desc.textContent=en?curGroup.enDesc:curGroup.desc
  const keys=allKeys.filter(curGroup.match).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))
  grid.innerHTML=''
  keys.forEach((k,idx)=>{
   const rec=bank[k]
   const quar=typeof WOOD228_QUARANTINED!=='undefined'&&WOOD228_QUARANTINED.has(k)
   const b=document.createElement('button')
   b.type='button'
   b.className='scRawChip'+(quar?' quar':'')
   b.dataset.raw=k
   const rmsVal=Array.isArray(rec)?Number(rec[2]||0):0
   const sub=rmsVal>0?`rms ${rmsVal.toFixed(3)}`:`${en?curGroup.enShort:curGroup.short} #${idx+1}`
   b.innerHTML=`<strong class="mono">${k}</strong><small>${quar?(en?'Quarantined':'已隔离'):sub}</small>`
   b.onclick=()=>playRawSample(k)
   grid.appendChild(b)
  })
 }

 function renderActiveTab(){
  document.querySelectorAll('#scMainTabs button').forEach(b=>{
   b.setAttribute('aria-pressed',String(b.dataset.sctab===state.tab))
  })
  $('scTechPane').hidden=state.tab!=='tech'
  $('scMatrixPane').hidden=state.tab!=='matrix'
  $('scRawPane').hidden=state.tab!=='raw'
  if(state.tab==='tech')renderTechView()
  else if(state.tab==='matrix')renderMatrixView()
  else renderRawView()
 }

 function syncControls(){
  const en=isEn()
  document.querySelectorAll('#scVel button').forEach(b=>b.classList.toggle('on',+b.dataset.v===state.vel))
  document.querySelectorAll('#scRoom button').forEach(b=>b.classList.toggle('on',+b.dataset.r===state.room))
  const resBtn=$('scResonate')
  if(resBtn){resBtn.classList.toggle('on',state.resonate);resBtn.textContent=state.resonate?(en?'Resonance On':'共振 开'):(en?'Resonance Off':'共振 关')}
  const rawRm=$('scRawRoom')
  if(rawRm)rawRm.classList.toggle('on',state.rawUseRoom)
  const pa=$('scPlayAll')
  if(pa)pa.textContent=pa.classList.contains('on')?(en?'Stop Sequence':'停止连播'):(en?'Play All':'依次连播')
  const hf=$('scHitForce'),hfv=$('scHitForceV')
  if(hf)hf.value=state.hitForce
  if(hfv)hfv.textContent=state.hitForce
 }

 function setShowcaseView(on){
  const view=$('showcaseView')
  if(!view)return
  if(on){
   halt()
   if(document.body.classList.contains('homing'))window.setHomeView?.(false,{silent:true})
   if(document.body.classList.contains('reading')||document.body.classList.contains('scoreReading')){
    document.body.classList.remove('reading','scoreReading')
    $('reading')?.setAttribute('aria-pressed','false')
   }
   document.body.classList.add('showcasing')
   view.hidden=false
   $('editView')?.setAttribute('aria-pressed','false')
   $('showcaseTab')?.setAttribute('aria-pressed','true')
   $('showcaseBtn')?.classList.add('on')
   $('showcaseBtn')?.setAttribute('aria-pressed','true')
   state.room=project?.room??toneDefaults.room
   syncControls()
   renderActiveTab()
  }else{
   stopAll(true)
   document.body.classList.remove('showcasing')
   view.hidden=true
   $('showcaseTab')?.setAttribute('aria-pressed','false')
   $('showcaseBtn')?.classList.remove('on')
   $('showcaseBtn')?.setAttribute('aria-pressed','false')
   if(!document.body.classList.contains('reading')&&!document.body.classList.contains('scoreReading')){
    $('editView')?.setAttribute('aria-pressed','true')
    if(typeof drawGrid==='function')drawGrid()
    if(typeof paintNeck==='function')paintNeck()
   }
  }
 }
 window.setShowcaseView=setShowcaseView

 function bindShowcase(){
  if(!$('showcaseView'))return
  const toggle=()=>setShowcaseView(!document.body.classList.contains('showcasing'))
  $('showcaseBtn')?.addEventListener('click',toggle)
  $('showcaseTab')?.addEventListener('click',()=>setShowcaseView(true))
  $('scBack')?.addEventListener('click',()=>setShowcaseView(false))
  $('scStop')?.addEventListener('click',()=>stopAll(true))

  $('scMainTabs')?.addEventListener('click',e=>{
   const b=e.target.closest('button[data-sctab]')
   if(!b)return
   state.tab=b.dataset.sctab
   renderActiveTab()
  })

  $('scSearch')?.addEventListener('input',e=>{
   state.query=e.target.value
   renderTechView()
  })

  $('scVel')?.addEventListener('click',e=>{
   const b=e.target.closest('button[data-v]')
   if(!b)return
   state.vel=+b.dataset.v
   syncControls()
  })

  $('scRoom')?.addEventListener('click',e=>{
   const b=e.target.closest('button[data-r]')
   if(!b)return
   state.room=+b.dataset.r
   syncControls()
  })

  $('scResonate')?.addEventListener('click',()=>{
   state.resonate=!state.resonate
   syncControls()
  })

  $('scRawRoom')?.addEventListener('click',()=>{
   state.rawUseRoom=!state.rawUseRoom
   syncControls()
  })

  $('scHitForce')?.addEventListener('input',e=>{
   state.hitForce=+e.target.value
   syncControls()
  })

  $('scPlayAll')?.addEventListener('click',async()=>{
   const en=isEn()
   const pa=$('scPlayAll')
   if(pa.classList.contains('on')){stopAll(true);return}
   const seq=++state.seqToken
   state.loopId=null
   pa.classList.add('on');pa.textContent=en?'Stop Sequence':'停止连播'
   if(state.tab==='tech'){
    const list=filteredTechniques()
    for(const item of list){
     if(state.seqToken!==seq||!document.body.classList.contains('showcasing'))break
     const card=document.querySelector(`.scCard[data-id="${item.id}"]`)
     card?.scrollIntoView({block:'nearest',behavior:'smooth'})
     const lbl=en&&TECH_EN[item.id]?TECH_EN[item.id].name:item.name
     const w=await renderAndPlayProject(item.build(state.vel),`.scCard[data-id="${item.id}"]`,lbl,seq)
     if(state.seqToken!==seq)break
     await new Promise(r=>setTimeout(r,Math.max(450,w+140)))
    }
   }else if(state.tab==='matrix'){
    const hitEn=window.GENMU_STRIKE_EN
    for(let si=0;si<spots.length;si++){
     for(let hi=0;hi<hands.length;hi++){
      if(state.seqToken!==seq||!document.body.classList.contains('showcasing'))break
      const sel=`.scMatCell[data-spot="${si}"][data-hand="${hi}"]`
      document.querySelector(sel)?.scrollIntoView({block:'nearest',behavior:'smooth'})
      const hits=[[0,state.hitForce,'body',si,hi]]
      const p=makeProj({bpm:120,len:960},{},hits)
      const lbl=en&&hitEn?`Body: ${hitEn.spots[si].name} × ${hitEn.hands[hi].name}`:`琴箱：${spots[si].name} × ${hands[hi].name}`
      const w=await renderAndPlayProject(p,sel,lbl,seq)
      if(state.seqToken!==seq)break
      await new Promise(r=>setTimeout(r,Math.min(720,Math.max(420,w))))
     }
    }
   }else{
    const cur=RAW_GROUPS.find(g=>g.id===state.rawGroup)||RAW_GROUPS[0]
    const keys=Object.keys(bank).filter(cur.match).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))
    for(const k of keys){
     if(state.seqToken!==seq||!document.body.classList.contains('showcasing'))break
     document.querySelector(`.scRawChip[data-raw="${k}"]`)?.scrollIntoView({block:'nearest',behavior:'smooth'})
     const w=await playRawSample(k,seq)
     if(state.seqToken!==seq||!w)break
     await new Promise(r=>setTimeout(r,Math.min(1100,Math.max(360,w))))
    }
   }
   if(state.seqToken===seq){
    pa.classList.remove('on');pa.textContent=isEn()?'Play All':'依次连播'
   }
  })

  document.addEventListener('genmu:langchange',()=>{
   syncControls()
   if(document.body.classList.contains('showcasing')){
    renderActiveTab()
    const now=$('scNow')
    if(now&&!active.length)now.textContent=isEn()?'Ready · Click any item to audition':'就绪 · 点击任意项目试听'
   }
  })

  document.addEventListener('keydown',e=>{
   if(!document.body.classList.contains('showcasing'))return
   if(e.key==='Escape'){
    if(state.loopId||active.length)stopAll(true)
    else setShowcaseView(false)
   }
  })
 }

 bindShowcase()
})()
