// Unified SampleResolver (pure zero-DOM).
// Cleanly separates:
//   (a) official excluded recordings (192 wood228 IDs — never selectable, never bypassed by aliases)
//   (b) profile-level user-quarantined sample IDs (`profile.quarantined`)
//   (c) non-enumerable fallback compatibility aliases installed on `bank`
// Never flattens `bank` via `{...bank}` or `Object.entries(bank)`.

const _ownProp = Object.prototype.hasOwnProperty
const _enumProp = Object.prototype.propertyIsEnumerable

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

 function classifySample(bankObj, id) {
  if (typeof id !== 'string' || !id) return 'missing'
  if (isOfficialExcluded(id)) return 'official-excluded'
  if (isUserQuarantined(id)) return 'user-quarantined'
  if (!bankObj || !bankObj[id]) return 'missing'
  if (isFallbackAlias(bankObj, id)) return 'fallback-alias'
  return 'direct'
 }

 function isSelectable(bankObj, id, opts) {
  if (!bankObj || typeof id !== 'string' || !bankObj[id]) return false
  const allowOfficial = Boolean(opts && opts.allowOfficialExcluded)
  const allowUser = Boolean(opts && opts.allowUserQuarantined)
  const allowAlias = !(opts && opts.allowFallbackAlias === false)
  if (!allowOfficial && isOfficialExcluded(id)) return false
  if (!allowUser && isUserQuarantined(id)) return false
  if (!allowAlias && isFallbackAlias(bankObj, id)) return false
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
  getSampleResolver
 }
}
