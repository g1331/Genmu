// Active wood228 modal guitar primitives consumed by packages/engine/coupling.js.
// Aggregate octave balance and early loss from air recordings, pooled across
// frets: [secondPartialDb, thirdPartialDb, fundamentalLossPerSec, stiffness, pluckFraction].
export const sixProfiles=[
 [-3,-10,1.05,.000022,.174],[-7,-15,1.10,.000034,.184],
 [-10,-20,1.15,.000026,.19],[-15,-25,1.28,.000021,.218],
 [-9,-22,1.32,.000017,.222],[-6,-19,1.52,.000014,.227]
]
// Distinct air, top and back modes [hz, decayPerSec, couplingWeight].
// The first five indices are also the injection points of hand/bridge contacts.
export const sixBoard=[[104,15,.56],[200,20,.51],[308,24,-.36],[391,32,.32],
 [512,39,-.25],[769,50,.19],[986,66,.16],[1113,73,-.12]]
export function sixPort(){
 const norm=Math.hypot(...sixBoard.map(x=>x[2]))
 const angle=.0105
 return {norm,c:Math.cos(angle)-1,s:Math.sin(angle)}
}
