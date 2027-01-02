// Unified SampleResolver (pure zero-DOM).
// Cleanly separates:
//   (a) official excluded recordings (192 wood228 IDs — never selectable, never bypassed by aliases)
//   (b) profile-level user-quarantined sample IDs (`profile.quarantined`)
//   (c) non-enumerable fallback compatibility aliases installed on `bank`
// Never flattens `bank` via `{...bank}` or `Object.entries(bank)`.

const _ownProp = Object.prototype.hasOwnProperty
const _enumProp = Object.prototype.propertyIsEnumerable
const _eventResolvers = new WeakMap()

function setEventResolver(ev, resolver) {
 if (ev && typeof ev === 'object' && resolver) _eventResolvers.set(ev, resolver)
}

function getEventResolver(ev) {
 return ev && typeof ev === 'object' ? (_eventResolvers.get(ev) || null) : null
}

function createSampleResolver(profile) {
 const prof = profile && profile.officialExcluded ? profile : OFFICIAL_WOOD228_PROFILE
 const cacheDigest = prof.cacheDigest || 'wood228@1'

 function isOfficialExcluded(id) {
  return typeof id === 'string' && prof.officialExcluded.has(id)
 }

 function isUserQuarantined(id) {
  return typeof id === 'string' && Boolean(prof.quarantined && prof.quarantined.has(id))
 }

 function isQuarantined(id) {
  return isOfficialExcluded(id) || isUserQuarantined(id)
 }

 function hasOwnRecord(bankObj, id) {
  return Boolean(bankObj && typeof id === 'string' && _ownProp.call(bankObj, id))
 }

 function isFallbackAlias(bankObj, id) {
  return Boolean(
   bankObj &&
   typeof id === 'string' &&
   _ownProp.call(bankObj, id) &&
   !_enumProp.call(bankObj, id)
  )
 }

 function isDirectSample(bankObj, id) {
  return Boolean(
   bankObj &&
   typeof id === 'string' &&
   _ownProp.call(bankObj, id) &&
   _enumProp.call(bankObj, id)
  )
 }

 function getAliasTarget(bankObj, id) {
  if (!isFallbackAlias(bankObj, id)) return null
  const rec = bankObj[id]
  if (rec && typeof rec._aliasTarget === 'string' && rec._aliasTarget.length) {
   return rec._aliasTarget
  }
  if (prof.quarantined && prof.quarantined.size > 0 && rec && typeof rec[4] === 'string' && rec[4].length) {
   for (const qId of prof.quarantined) {
    if (isDirectSample(bankObj, qId) && bankObj[qId] && bankObj[qId][4] === rec[4]) {
     return qId
    }
   }
  }
  return null
 }

 function classifySample(bankObj, id) {
  if (typeof id !== 'string' || !id) return 'missing'
  if (isOfficialExcluded(id)) return 'official-excluded'
  if (isUserQuarantined(id)) return 'user-quarantined'
  if (!bankObj || !bankObj[id]) return 'missing'
  if (isFallbackAlias(bankObj, id)) {
   const target = getAliasTarget(bankObj, id)
   if (target) {
    if (isOfficialExcluded(target)) return 'official-excluded'
    if (isUserQuarantined(target)) return 'user-quarantined'
   }
   return 'fallback-alias'
  }
  return 'direct'
 }

 function isSelectable(bankObj, id, opts) {
  let bObj = bankObj
  let sampleId = id
  let options = opts
  if (typeof bankObj === 'string') {
   bObj = typeof bank !== 'undefined' ? bank : null
   sampleId = bankObj
   options = id
  }
  if (!bObj || typeof sampleId !== 'string' || !bObj[sampleId]) return false
  const allowOfficial = Boolean(options && options.allowOfficialExcluded)
  const allowUser = Boolean(options && options.allowUserQuarantined)
  const allowAlias = !(options && options.allowFallbackAlias === false)
  if (!allowOfficial && isOfficialExcluded(sampleId)) return false
  if (!allowUser && isUserQuarantined(sampleId)) return false
  if (isFallbackAlias(bObj, sampleId)) {
   if (!allowAlias) return false
   const target = getAliasTarget(bObj, sampleId)
   if (target) {
    if (!allowOfficial && isOfficialExcluded(target)) return false
    if (!allowUser && isUserQuarantined(target)) return false
   }
  }
  return true
 }

 function getRecord(bankObj, id, opts) {
  if (!bankObj || typeof id !== 'string') return null
  if (opts && (opts.strict || opts.allowFallbackAlias === false || opts.excludeQuarantined)) {
   if (!isSelectable(bankObj, id, opts)) return null
  }
  return bankObj[id] || null
 }

 function getSteelCal(id) {
  if (typeof id !== 'string') return null
  const ov = prof.overrides && prof.overrides.steelCal
  if (ov && _ownProp.call(ov, id)) return ov[id]
  return prof.steelCal && _ownProp.call(prof.steelCal, id) ? prof.steelCal[id] : null
 }

 function getHarmCal(id) {
  if (typeof id !== 'string') return null
  const ov = prof.overrides && prof.overrides.harmCal
  if (ov && _ownProp.call(ov, id)) return ov[id]
  return prof.harmCal && _ownProp.call(prof.harmCal, id) ? prof.harmCal[id] : null
 }

 function getContactCal(id) {
  if (typeof id !== 'string') return null
  const ov = prof.overrides && prof.overrides.contactCal
  if (ov && _ownProp.call(ov, id)) return ov[id]
  return prof.contactCal && _ownProp.call(prof.contactCal, id) ? prof.contactCal[id] : null
 }

 function getCachePrefix(sampleRate) {
  const sr = Number(sampleRate) || 48000
  return cacheDigest + '@' + sr
 }

 function cacheKey(id, sampleRate) {
  return getCachePrefix(sampleRate) + ':' + id
 }

 return Object.freeze({
  profile: prof,
  cacheDigest,
  isOfficialExcluded,
  isUserQuarantined,
  isQuarantined,
  hasOwnRecord,
  isFallbackAlias,
  isDirectSample,
  getAliasTarget,
  classifySample,
  isSelectable,
  getRecord,
  getSteelCal,
  getHarmCal,
  getContactCal,
  getCachePrefix,
  cacheKey
 })
}

const DEFAULT_SAMPLE_RESOLVER = createSampleResolver(OFFICIAL_WOOD228_PROFILE)
const _resolverCache = new WeakMap()
_resolverCache.set(OFFICIAL_WOOD228_PROFILE, DEFAULT_SAMPLE_RESOLVER)

function getSampleResolver(trackOrProject) {
 const prof = getActiveInstrumentProfile(trackOrProject)
 if (prof === OFFICIAL_WOOD228_PROFILE) return DEFAULT_SAMPLE_RESOLVER
 let res = _resolverCache.get(prof)
 if (!res) {
  res = createSampleResolver(prof)
  _resolverCache.set(prof, res)
 }
 return res
}

if (typeof module !== 'undefined' && module.exports) {
 module.exports = {
  DEFAULT_SAMPLE_RESOLVER,
  createSampleResolver,
  getSampleResolver,
  setEventResolver,
  getEventResolver
 }
}
