// Authoritative declarative instrument profile compiler & registry (pure zero-DOM).
// Compiles OFFICIAL_WOOD228_DATA into an immutable OfficialWood228Profile and exposes
// read-only backward-compatible globals for the wood228 audio engine.

function deepFreezeProfileValue(value) {
 if (!value || typeof value !== 'object') return value
 if (Object.isFrozen(value)) return value
 if (Array.isArray(value)) {
  for (let i = 0; i < value.length; i++) deepFreezeProfileValue(value[i])
  return Object.freeze(value)
 }
 const keys = Object.keys(value)
 for (let i = 0; i < keys.length; i++) deepFreezeProfileValue(value[keys[i]])
 return Object.freeze(value)
}

function createReadOnlyIdSet(iterable) {
 const inner = new Set()
 if (iterable && typeof iterable[Symbol.iterator] === 'function') {
  for (const item of iterable) {
   if (typeof item === 'string' && item.length) inner.add(item)
  }
 }
 const wrapper = {
  has(id) {
   return inner.has(id)
  },
  get size() {
   return inner.size
  },
  values() {
   return inner.values()
  },
  keys() {
   return inner.keys()
  },
  entries() {
   return inner.entries()
  },
  forEach(callback, thisArg) {
   inner.forEach(val => callback.call(thisArg, val, val, wrapper))
  },
  [Symbol.iterator]() {
   return inner[Symbol.iterator]()
  }
 }
 return Object.freeze(wrapper)
}

function clonePlainMap(obj) {
 const out = Object.create(null)
 if (!obj || typeof obj !== 'object') return out
 const keys = Object.keys(obj)
 for (let i = 0; i < keys.length; i++) {
  const k = keys[i]
  const v = obj[k]
  out[k] = Array.isArray(v) ? v.slice() : (v && typeof v === 'object' ? { ...v } : v)
 }
 return out
}

function compileInstrumentProfile(rawData, baseProfile = null) {
 const base = baseProfile || null
 const src = rawData && typeof rawData === 'object' ? rawData : {}

 const officialExcluded = base
  ? base.officialExcluded
  : createReadOnlyIdSet(src.quarantined || [])

 const userQuarantineIds = base
  ? (src.quarantined || src.userQuarantined || [])
  : (src.userQuarantined || [])
 const quarantined = createReadOnlyIdSet(userQuarantineIds)

 const steelCal = base && !src.steelCal ? base.steelCal : deepFreezeProfileValue(clonePlainMap(src.steelCal))
 const harmCal = base && !src.harmCal ? base.harmCal : deepFreezeProfileValue(clonePlainMap(src.harmCal))
 const contactCal = base && !src.contactCal ? base.contactCal : deepFreezeProfileValue(clonePlainMap(src.contactCal))

 const overrides = src.overrides && typeof src.overrides === 'object'
  ? deepFreezeProfileValue({
   steelCal: src.overrides.steelCal ? clonePlainMap(src.overrides.steelCal) : null,
   harmCal: src.overrides.harmCal ? clonePlainMap(src.overrides.harmCal) : null,
   contactCal: src.overrides.contactCal ? clonePlainMap(src.overrides.contactCal) : null
  })
  : null

 const strings = Array.isArray(src.strings)
  ? deepFreezeProfileValue(src.strings.map(s => ({ ...s, nativeBass: s.nativeBass ? { ...s.nativeBass, layerColours: s.nativeBass.layerColours ? s.nativeBass.layerColours.slice() : undefined } : undefined })))
  : (base ? base.strings : deepFreezeProfileValue([]))

 const bodyEq = Array.isArray(src.bodyEq)
  ? deepFreezeProfileValue(src.bodyEq.map(b => ({ ...b })))
  : (base ? base.bodyEq : deepFreezeProfileValue([]))

 const selectionPolicy = src.selectionPolicy
  ? deepFreezeProfileValue(JSON.parse(JSON.stringify(src.selectionPolicy)))
  : (base ? base.selectionPolicy : deepFreezeProfileValue({}))

 const roomIr = src.roomIr
  ? deepFreezeProfileValue({ ...src.roomIr })
  : (base ? base.roomIr : deepFreezeProfileValue({ id: 'room_wood228', sampleRate: 48000, frames: 45600, channels: 2, durationSec: 0.95 }))

 const id = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : (base ? base.id : 'official-wood228')
 const version = typeof src.version === 'string' && src.version.trim() ? src.version.trim() : (base ? base.version : '1')
 const engine = typeof src.engine === 'string' && src.engine.trim() ? src.engine.trim() : (base ? base.engine : 'wood228')
 const hashPart = typeof src.hash === 'string' && src.hash.trim() ? src.hash.trim() : ''
 const cacheDigest = typeof src.cacheDigest === 'string' && src.cacheDigest.trim()
  ? src.cacheDigest.trim()
  : (hashPart ? `${id}@${hashPart}` : (base && id === base.id ? base.cacheDigest : `${id}@${version}`))

 return Object.freeze({
  schemaVersion: Number(src.schemaVersion) || (base ? base.schemaVersion : 1),
  id,
  version,
  engine,
  cacheDigest,
  name: typeof src.name === 'string' && src.name.trim() ? src.name.trim() : (base ? base.name : 'Wood 228 (Official)'),
  strings,
  bodyEq,
  selectionPolicy,
  roomIr,
  officialExcluded,
  quarantined,
  steelCal,
  harmCal,
  contactCal,
  overrides
 })
}

const OFFICIAL_WOOD228_PROFILE = compileInstrumentProfile(
 typeof OFFICIAL_WOOD228_DATA !== 'undefined' ? OFFICIAL_WOOD228_DATA : {}
)

// Read-only backward-compatible global views backed by the immutable OfficialWood228Profile.
const WOOD228_QUARANTINED = OFFICIAL_WOOD228_PROFILE.officialExcluded
const WOOD228_STEEL_CAL = OFFICIAL_WOOD228_PROFILE.steelCal
const WOOD228_HARM_CAL = OFFICIAL_WOOD228_PROFILE.harmCal
const WOOD228_CONTACT_CAL = OFFICIAL_WOOD228_PROFILE.contactCal

const _compiledCustomProfiles = new WeakMap()
const _registeredProfiles = new Map()
_registeredProfiles.set(OFFICIAL_WOOD228_PROFILE.id, OFFICIAL_WOOD228_PROFILE)

function registerInstrumentProfile(rawOrCompiled) {
 if (!rawOrCompiled || typeof rawOrCompiled !== 'object') return null
 const compiled = rawOrCompiled.officialExcluded && Object.isFrozen(rawOrCompiled)
  ? rawOrCompiled
  : compileInstrumentProfile(rawOrCompiled, OFFICIAL_WOOD228_PROFILE)
 _registeredProfiles.set(compiled.id, compiled)
 return compiled
}

function getActiveInstrumentProfile(trackOrProject) {
 if (!trackOrProject || typeof trackOrProject !== 'object') return OFFICIAL_WOOD228_PROFILE
 if (trackOrProject.officialExcluded && trackOrProject.selectionPolicy && Object.isFrozen(trackOrProject)) {
  return trackOrProject
 }
 let inst = trackOrProject.instrument
 if (!inst && Array.isArray(trackOrProject.tracks) && trackOrProject.tracks.length) {
  const idx = Number.isInteger(trackOrProject.activeTrack)
   ? Math.max(0, Math.min(trackOrProject.tracks.length - 1, trackOrProject.activeTrack))
   : 0
  inst = trackOrProject.tracks[idx]?.instrument
 }
 if (!inst || typeof inst !== 'object') return OFFICIAL_WOOD228_PROFILE
 const hasCustomSpec = Boolean(
  (inst.id && inst.id !== OFFICIAL_WOOD228_PROFILE.id) ||
  inst.hash ||
  inst.cacheDigest ||
  inst.quarantined ||
  inst.userQuarantined ||
  inst.overrides ||
  inst.bodyEq ||
  inst.strings ||
  inst.selectionPolicy ||
  inst.roomIr
 )
 if (!hasCustomSpec) return OFFICIAL_WOOD228_PROFILE
 if (_compiledCustomProfiles.has(inst)) return _compiledCustomProfiles.get(inst)

 let merged = inst
 const projDef = inst.id && trackOrProject.instruments && typeof trackOrProject.instruments === 'object'
  ? trackOrProject.instruments[inst.id]
  : null
 const regDef = inst.id ? _registeredProfiles.get(inst.id) : null
 if (projDef && typeof projDef === 'object') {
  merged = { ...projDef, ...inst }
 }
 const compiled = compileInstrumentProfile(merged, regDef || OFFICIAL_WOOD228_PROFILE)
 _compiledCustomProfiles.set(inst, compiled)
 return compiled
}

function getInstrumentCacheDigest(trackOrProject) {
 if (typeof trackOrProject === 'string') {
  return trackOrProject.trim() || OFFICIAL_WOOD228_PROFILE.cacheDigest
 }
 if (trackOrProject && typeof trackOrProject === 'object' && typeof trackOrProject.cacheDigest === 'string' && trackOrProject.cacheDigest) {
  return trackOrProject.cacheDigest
 }
 return getActiveInstrumentProfile(trackOrProject).cacheDigest
}

if (typeof module !== 'undefined' && module.exports) {
 module.exports = {
  OFFICIAL_WOOD228_PROFILE,
  WOOD228_QUARANTINED,
  WOOD228_STEEL_CAL,
  WOOD228_HARM_CAL,
  WOOD228_CONTACT_CAL,
  createReadOnlyIdSet,
  compileInstrumentProfile,
  registerInstrumentProfile,
  getActiveInstrumentProfile,
  getInstrumentCacheDigest
 }
}
