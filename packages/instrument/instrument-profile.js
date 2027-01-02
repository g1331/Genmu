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

const TRUSTED_BUNDLED_ROOM_IRS = Object.freeze({
 room_wood228: Object.freeze({
  id: 'room_wood228',
  sampleRate: 48000,
  frames: 45600,
  channels: 2,
  durationSec: 0.95
 })
})

const VALID_BODY_EQ_TYPES = new Set(['peaking', 'lowshelf', 'highshelf', 'lowpass', 'highpass'])

function _clampNum(value, min, max, fallback) {
 const n = Number(value)
 if (!Number.isFinite(n)) return fallback
 return n < min ? min : (n > max ? max : n)
}

function fnv1a64Hex(str) {
 let h = 0xcbf29ce484222325n
 const prime = 0x100000001b3n
 const mask = 0xffffffffffffffffn
 for (let i = 0; i < str.length; i++) {
  const code = str.charCodeAt(i)
  h ^= BigInt(code & 0xff)
  h = (h * prime) & mask
  if (code > 0xff) {
   h ^= BigInt((code >>> 8) & 0xff)
   h = (h * prime) & mask
  }
 }
 return h.toString(16).padStart(16, '0')
}

function canonicalProfileJson(value) {
 if (value === null || typeof value !== 'object') {
  return JSON.stringify(value)
 }
 if (Array.isArray(value)) {
  const parts = []
  for (let i = 0; i < value.length; i++) {
   parts.push(value[i] === undefined ? 'null' : canonicalProfileJson(value[i]))
  }
  return '[' + parts.join(',') + ']'
 }
 const keys = Object.keys(value).sort()
 const parts = []
 for (let i = 0; i < keys.length; i++) {
  const k = keys[i]
  const v = value[k]
  if (v === undefined) continue
  parts.push(JSON.stringify(k) + ':' + canonicalProfileJson(v))
 }
 return '{' + parts.join(',') + '}'
}

function createReadOnlyIdSet(iterable) {
 const inner = new Set()
 if (iterable && typeof iterable[Symbol.iterator] === 'function') {
  for (const item of iterable) {
   if (typeof item === 'string' && item.length > 0 && item.length <= 64) {
    inner.add(item)
    if (inner.size >= 4096) break
   }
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
 if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out
 const keys = Object.keys(obj)
 for (let i = 0; i < keys.length; i++) {
  const k = keys[i]
  if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
  const v = obj[k]
  out[k] = Array.isArray(v) ? v.slice() : (v && typeof v === 'object' ? { ...v } : v)
 }
 return out
}

function hasAnyKeys(obj) {
 if (!obj || typeof obj !== 'object') return false
 for (const k in obj) {
  if (Object.prototype.hasOwnProperty.call(obj, k)) return true
 }
 return false
}

function sanitizeRoomIr(rawIr, baseIr, isBaseOfficial) {
 const fallback = (baseIr && TRUSTED_BUNDLED_ROOM_IRS[baseIr.id]) || TRUSTED_BUNDLED_ROOM_IRS.room_wood228
 if (!rawIr || typeof rawIr !== 'object' || Array.isArray(rawIr)) {
  return baseIr || fallback
 }
 const reqId = typeof rawIr.id === 'string' && rawIr.id.trim() ? rawIr.id.trim() : fallback.id
 const trusted = TRUSTED_BUNDLED_ROOM_IRS[reqId] || fallback
 const sendScale = rawIr.sendScale !== undefined && rawIr.sendScale !== null
  ? _clampNum(rawIr.sendScale, 0, 2, 1)
  : (baseIr && Number.isFinite(baseIr.sendScale) ? _clampNum(baseIr.sendScale, 0, 2, 1) : 1)
 if (!isBaseOfficial && baseIr && trusted.id === baseIr.id && sendScale === (baseIr.sendScale ?? 1)) {
  return baseIr
 }
 const out = {
  id: trusted.id,
  sampleRate: trusted.sampleRate,
  frames: trusted.frames,
  channels: trusted.channels,
  durationSec: trusted.durationSec
 }
 if (sendScale !== 1) out.sendScale = sendScale
 return deepFreezeProfileValue(out)
}

function sanitizeBodyEq(rawEq, baseEq) {
 if (!Array.isArray(rawEq)) return baseEq || deepFreezeProfileValue([])
 const limit = Math.min(rawEq.length, 16)
 const out = []
 for (let i = 0; i < limit; i++) {
  const b = rawEq[i]
  if (!b || typeof b !== 'object' || Array.isArray(b)) continue
  const type = typeof b.type === 'string' && VALID_BODY_EQ_TYPES.has(b.type) ? b.type : 'peaking'
  const entry = {
   type,
   frequency: _clampNum(b.frequency, 20, 20000, 1000),
   Q: _clampNum(b.Q, 0.1, 20, 1.0),
   gain: _clampNum(b.gain, -24, 24, 0)
  }
  if (typeof b.id === 'string' && b.id.trim()) entry.id = b.id.trim().slice(0, 32)
  out.push(entry)
 }
 return deepFreezeProfileValue(out)
}

function sanitizeStrings(rawStrings, baseStrings) {
 if (!Array.isArray(rawStrings)) return baseStrings || deepFreezeProfileValue([])
 const limit = Math.min(rawStrings.length, 6)
 const out = []
 for (let i = 0; i < limit; i++) {
  const s = rawStrings[i]
  if (!s || typeof s !== 'object' || Array.isArray(s)) continue
  const copy = { ...s }
  delete copy.__proto__
  delete copy.constructor
  delete copy.prototype
  if (copy.baseGain !== undefined) copy.baseGain = _clampNum(copy.baseGain, 0, 4, 1)
  if (copy.neutralEdgePlain !== undefined) copy.neutralEdgePlain = _clampNum(copy.neutralEdgePlain, 0, 1, 0.43)
  if (copy.neutralEdgeSweep !== undefined) copy.neutralEdgeSweep = _clampNum(copy.neutralEdgeSweep, 0, 1, 0.39)
  if (copy.panWeight !== undefined) copy.panWeight = _clampNum(copy.panWeight, -1, 1, 0)
  if (copy.tiltScale !== undefined) copy.tiltScale = _clampNum(copy.tiltScale, 0, 20, 7.4)
  if (copy.rightTapScale !== undefined) copy.rightTapScale = _clampNum(copy.rightTapScale, 0, 1, 0.044)
  if (copy.nativeBass && typeof copy.nativeBass === 'object' && !Array.isArray(copy.nativeBass)) {
   copy.nativeBass = {
    ...copy.nativeBass,
    layerColours: Array.isArray(copy.nativeBass.layerColours) ? copy.nativeBass.layerColours.slice(0, 16) : undefined
   }
  } else {
   delete copy.nativeBass
  }
  out.push(copy)
 }
 return deepFreezeProfileValue(out)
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

 let overrides = null
 if (src.overrides && typeof src.overrides === 'object' && !Array.isArray(src.overrides)) {
  const ovSteel = src.overrides.steelCal ? clonePlainMap(src.overrides.steelCal) : null
  const ovHarm = src.overrides.harmCal ? clonePlainMap(src.overrides.harmCal) : null
  const ovContact = src.overrides.contactCal ? clonePlainMap(src.overrides.contactCal) : null
  if (hasAnyKeys(ovSteel) || hasAnyKeys(ovHarm) || hasAnyKeys(ovContact)) {
   overrides = deepFreezeProfileValue({
    steelCal: hasAnyKeys(ovSteel) ? ovSteel : null,
    harmCal: hasAnyKeys(ovHarm) ? ovHarm : null,
    contactCal: hasAnyKeys(ovContact) ? ovContact : null
   })
  }
 }

 const strings = Array.isArray(src.strings)
  ? sanitizeStrings(src.strings, base ? base.strings : null)
  : (base ? base.strings : deepFreezeProfileValue([]))

 const bodyEq = Array.isArray(src.bodyEq)
  ? sanitizeBodyEq(src.bodyEq, base ? base.bodyEq : null)
  : (base ? base.bodyEq : deepFreezeProfileValue([]))

 const selectionPolicy = src.selectionPolicy && typeof src.selectionPolicy === 'object' && !Array.isArray(src.selectionPolicy)
  ? deepFreezeProfileValue(JSON.parse(JSON.stringify(src.selectionPolicy)))
  : (base ? base.selectionPolicy : deepFreezeProfileValue({}))

 const roomIr = sanitizeRoomIr(src.roomIr, base ? base.roomIr : null, !base)

 const id = typeof src.id === 'string' && src.id.trim() ? src.id.trim().slice(0, 128) : (base ? base.id : 'official-wood228')
 const version = typeof src.version === 'string' && src.version.trim() ? src.version.trim().slice(0, 64) : (base ? base.version : '1')
 const engine = typeof src.engine === 'string' && src.engine.trim() ? src.engine.trim().slice(0, 64) : (base ? base.engine : 'wood228')
 const hashPart = typeof src.hash === 'string' && src.hash.trim() ? src.hash.trim().slice(0, 128) : ''

 let isOfficialNeutral = false
 let cacheDigest = 'wood228@1'
 if (!base) {
  isOfficialNeutral = true
  cacheDigest = typeof src.cacheDigest === 'string' && src.cacheDigest.trim() ? src.cacheDigest.trim() : 'wood228@1'
 } else {
  const ref = typeof OFFICIAL_WOOD228_PROFILE !== 'undefined' && OFFICIAL_WOOD228_PROFILE ? OFFICIAL_WOOD228_PROFILE : base
  const sameField = (a, b) => a === b || canonicalProfileJson(a) === canonicalProfileJson(b)
  const steelCalSame = sameField(steelCal, ref.steelCal)
  const harmCalSame = sameField(harmCal, ref.harmCal)
  const contactCalSame = sameField(contactCal, ref.contactCal)
  const stringsSame = sameField(strings, ref.strings)
  const bodyEqSame = sameField(bodyEq, ref.bodyEq)
  const policySame = sameField(selectionPolicy, ref.selectionPolicy)
  const roomIrSame = sameField(roomIr, ref.roomIr)
  const quarantinedArr = Array.from(quarantined).sort()
  isOfficialNeutral = Boolean(
   id === ref.id &&
   version === ref.version &&
   engine === ref.engine &&
   !hashPart &&
   quarantinedArr.length === 0 &&
   !overrides &&
   steelCalSame &&
   harmCalSame &&
   contactCalSame &&
   stringsSame &&
   bodyEqSame &&
   policySame &&
   roomIrSame
  )
  if (isOfficialNeutral) {
   cacheDigest = ref.cacheDigest || 'wood228@1'
  } else {
   const canonicalSpec = canonicalProfileJson({
    id,
    version,
    engine,
    hash: hashPart,
    quarantined: quarantinedArr,
    strings: stringsSame ? '__official__' : strings,
    bodyEq: bodyEqSame ? '__official__' : bodyEq,
    selectionPolicy: policySame ? '__official__' : selectionPolicy,
    roomIr: roomIrSame ? '__official__' : roomIr,
    steelCal: steelCalSame ? '__official__' : steelCal,
    harmCal: harmCalSame ? '__official__' : harmCal,
    contactCal: contactCalSame ? '__official__' : contactCal,
    overrides
   })
   cacheDigest = 'prof:' + fnv1a64Hex(canonicalSpec)
  }
 }

 return Object.freeze({
  schemaVersion: Number(src.schemaVersion) || (base ? base.schemaVersion : 1),
  id,
  version,
  engine,
  cacheDigest,
  isOfficialNeutral,
  name: typeof src.name === 'string' && src.name.trim() ? src.name.trim().slice(0, 200) : (base ? base.name : 'Wood 228 (Official)'),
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
  inst.quarantined ||
  inst.userQuarantined ||
  inst.overrides ||
  inst.steelCal ||
  inst.harmCal ||
  inst.contactCal ||
  inst.bodyEq ||
  inst.strings ||
  inst.selectionPolicy ||
  inst.roomIr
 )
 if (!hasCustomSpec) return OFFICIAL_WOOD228_PROFILE

 const projMap = trackOrProject.instruments && typeof trackOrProject.instruments === 'object' && !Array.isArray(trackOrProject.instruments)
  ? trackOrProject.instruments
  : null
 const projDef = projMap
  ? ((inst.hash && projMap[inst.hash]) || (inst.id && projMap[inst.id]) || null)
  : null
 const regDef = inst.id ? _registeredProfiles.get(inst.id) : null
 if (!projDef && _compiledCustomProfiles.has(inst)) return _compiledCustomProfiles.get(inst)

 let merged = inst
 if (projDef && typeof projDef === 'object' && !Array.isArray(projDef)) {
  merged = { ...projDef, ...inst }
 }
 const compiled = compileInstrumentProfile(merged, regDef || OFFICIAL_WOOD228_PROFILE)
 if (!projDef) _compiledCustomProfiles.set(inst, compiled)
 return compiled
}

function getInstrumentCacheDigest(trackOrProject) {
 if (typeof trackOrProject === 'string') {
  return trackOrProject.trim() || OFFICIAL_WOOD228_PROFILE.cacheDigest
 }
 if (
  trackOrProject &&
  typeof trackOrProject === 'object' &&
  trackOrProject.officialExcluded &&
  Object.isFrozen(trackOrProject) &&
  typeof trackOrProject.cacheDigest === 'string' &&
  trackOrProject.cacheDigest
 ) {
  return trackOrProject.cacheDigest
 }
 return getActiveInstrumentProfile(trackOrProject).cacheDigest
}

if (typeof module !== 'undefined' && module.exports) {
 module.exports = {
  OFFICIAL_WOOD228_PROFILE,
  TRUSTED_BUNDLED_ROOM_IRS,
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
