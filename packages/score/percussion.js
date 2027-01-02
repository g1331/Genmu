import { clamp } from '../shared/utils.js';
import { bodyTracks } from './import-gp.js';

// 100% Pure Acoustic Guitar Percussion Mapping:
// Maps every GP drum/percussion/body-hit track strictly to real acoustic guitar
// body/string percussion (PM palm-heel kick, 5x5 body/tap strikes, fretboard slap).
export function isPercussionTrack(track,staff){
 if(staff?.isPercussion)return true
 const name=(track?.name||'').trim()
 return /^(?:drum(?:s|kit| set)?|percussion|body[ _-]*(?:hit|tap|perc)|打击乐器?|打击|敲击|拍箱|琴箱击打|cajon)$/i.test(name)&&(!staff||staff.tuning.length!==6)
}
export function percussionTracks(score){
 return score.tracks.flatMap(t=>t.staves.filter(s=>isPercussionTrack(t,s)))
}
export function companionTracks(score){
 if(bodyTracks(score).length)return []
 return score.tracks.filter(t=>!t.playbackInfo?.isMute).flatMap(t=>t.staves.filter(s=>isPercussionTrack(t,s)))
}
export function companionHit(audioNote,dyn,time){
 if(!Number.isFinite(audioNote)||audioNote<20||audioNote>100)return null
 // [type, spot(0..4), contact(0..4), velocityOffset]
 // spots: 0=lower bout, 1=near bridge, 2=soundhole edge, 3=upper bout, 4=side/rib
 // hands: 0=palm heel, 1=finger pad, 2=fingertip, 3=fingernail, 4=knuckle
 const map={
  // Kicks -> PM palm-heel soundhole kick
  35:['pm',2,0,8],
  36:['pm',2,0,10],
  // Snare / Rim / Side Stick / Clap -> crisp fretboard slap & knuckle side-rim tap
  37:['tap',4,4,-4],
  38:['slap',3,1,-4],
  39:['slap',3,2,-6],
  40:['slap',3,1,-2],
  // Toms -> 5x5 acoustic guitar body strikes graded from lower bout to upper bout
  41:['body',0,0,4],
  43:['body',0,1,2],
  45:['body',1,1,0],
  47:['body',2,1,-2],
  48:['body',3,1,-4],
  50:['body',3,2,-6],
  // Hi-hats -> subtle high-panel / side nail & fingertip taps
  42:['tap',4,3,-18],
  44:['tap',4,2,-16],
  46:['tap',3,3,-14],
  // Cymbals / Ride / Splash / Cowbell / Tambourine -> crisp upper-panel / side taps
  49:['tap',3,3,-8],
  51:['tap',4,3,-15],
  52:['tap',4,3,-10],
  53:['tap',4,4,-12],
  54:['tap',3,3,-18],
  55:['tap',3,3,-12],
  56:['tap',4,4,-8],
  57:['tap',3,3,-8],
  58:['slap',4,3,-12],
  59:['tap',4,3,-15],
  // Bongos / Congas / Timbales / Agogo / Shakers / Woodblocks / Claves (60..77)
  60:['body',3,2,-6],
  61:['body',2,1,-4],
  62:['body',3,2,-8],
  63:['body',2,1,-4],
  64:['body',0,1,0],
  65:['tap',4,2,-6],
  66:['body',3,2,-4],
  67:['tap',4,4,-10],
  68:['tap',3,4,-10],
  69:['tap',3,3,-18],
  70:['tap',4,3,-18],
  71:['tap',4,3,-16],
  72:['tap',3,3,-16],
  73:['tap',4,3,-15],
  74:['tap',3,3,-15],
  75:['tap',4,4,-6],
  76:['tap',4,4,-6],
  77:['tap',3,4,-4],
  // Extended GM percussion (Cuica / Triangle / Shaker / Castanets / Surdo)
  78:['body',3,2,-8],
  79:['body',2,1,-6],
  80:['tap',4,3,-14],
  81:['tap',3,3,-12],
  82:['tap',4,3,-18],
  83:['tap',3,3,-16],
  84:['tap',3,3,-16],
  85:['tap',4,4,-8],
  86:['body',0,1,0],
  87:['body',0,0,2]
 }
 const a=map[audioNote]||(audioNote<40?['body',0,1,-2]:['tap',3,2,-12])
 return [time,clamp(26+(dyn??4)*7+a[3],16,98),...a.slice(0,3)]
}
