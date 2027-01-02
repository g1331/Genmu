// Unified SampleResolver (pure zero-DOM).
// Cleanly separates:
//   (a) official excluded recordings (192 wood228 IDs — never selectable, never bypassed by aliases)
//   (b) profile-level user-quarantined sample IDs (`profile.quarantined`)
//   (c) non-enumerable fallback compatibility aliases installed on `bank`
// Never flattens `bank` via `{...bank}` or `Object.entries(bank)`.
import { OFFICIAL_WOOD228_PROFILE, getActiveInstrumentProfile } from './instrument-profile.js';
import { bankProvider } from './bank-provider.js';

const _ownProp = Object.prototype.hasOwnProperty
const _enumProp = Object.prototype.propertyIsEnumerable
const _eventResolvers = new WeakMap()

export function setEventResolver(ev, resolver) {
 if (ev && typeof ev === 'object' && resolver) _eventResolvers.set(ev, resolver)
}

export function getEventResolver(ev) {
 return ev && typeof ev === 'object' ? (_eventResolvers.get(ev) || null) : null
}

export function createSampleResolver(profile, bankSourceOrGetter) {
 const prof = profile && profile.officialExcluded ? profile : OFFICIAL_WOOD228_PROFILE
 const cacheDigest = prof.cacheDigest || 'wood228@1'
 const resolveDefaultBank = typeof bankSourceOrGetter === 'function'
  ? bankSourceOrGetter
  : (bankSourceOrGetter && typeof bankSourceOrGetter === 'object'
   ? () => bankSourceOrGetter
   : () => bankProvider.getBank())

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
  let bObj = bankObj, sampleId = id
  if (typeof bankObj === 'string' && id === undefined) {
   bObj = resolveDefaultBank()
   sampleId = bankObj
  }
  return Boolean(bObj && typeof sampleId === 'string' && _ownProp.call(bObj, sampleId))
 }

 function isFallbackAlias(bankObj, id) {
  let bObj = bankObj, sampleId = id
  if (typeof bankObj === 'string' && id === undefined) {
   bObj = resolveDefaultBank()
   sampleId = bankObj
  }
  return Boolean(
   bObj &&
   typeof sampleId === 'string' &&
   _ownProp.call(bObj, sampleId) &&
   !_enumProp.call(bObj, sampleId)
  )
 }

 function isDirectSample(bankObj, id) {
  let bObj = bankObj, sampleId = id
  if (typeof bankObj === 'string' && id === undefined) {
   bObj = resolveDefaultBank()
   sampleId = bankObj
  }
  return Boolean(
   bObj &&
   typeof sampleId === 'string' &&
   _ownProp.call(bObj, sampleId) &&
   _enumProp.call(bObj, sampleId)
  )
 }

 function getAliasTarget(bankObj, id) {
  let bObj = bankObj, sampleId = id
  if (typeof bankObj === 'string' && id === undefined) {
   bObj = resolveDefaultBank()
   sampleId = bankObj
  }
  if (!isFallbackAlias(bObj, sampleId)) return null
  const rec = bObj[sampleId]
  if (rec && typeof rec._aliasTarget === 'string' && rec._aliasTarget.length) {
   return rec._aliasTarget
  }
  if (prof.quarantined && prof.quarantined.size > 0 && rec && typeof rec[4] === 'string' && rec[4].length) {
   for (const qId of prof.quarantined) {
    if (isDirectSample(bObj, qId) && bObj[qId] && bObj[qId][4] === rec[4]) {
     return qId
    }
   }
  }
  return null
 }

 function classifySample(bankObj, id) {
  let bObj = bankObj, sampleId = id
  if (typeof bankObj === 'string' && id === undefined) {
   bObj = resolveDefaultBank()
   sampleId = bankObj
  }
  if (typeof sampleId !== 'string' || !sampleId) return 'missing'
  if (isOfficialExcluded(sampleId)) return 'official-excluded'
  if (isUserQuarantined(sampleId)) return 'user-quarantined'
  if (!bObj || !bObj[sampleId]) return 'missing'
  if (isFallbackAlias(bObj, sampleId)) {
   const target = getAliasTarget(bObj, sampleId)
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
   bObj = resolveDefaultBank()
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
  let bObj = bankObj
  let sampleId = id
  let options = opts
  if (typeof bankObj === 'string') {
   bObj = resolveDefaultBank()
   sampleId = bankObj
   options = id
  }
  if (!bObj || typeof sampleId !== 'string') return null
  if (options && (options.strict || options.allowFallbackAlias === false || options.excludeQuarantined)) {
   if (!isSelectable(bObj, sampleId, options)) return null
  }
  return bObj[sampleId] || null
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

export const DEFAULT_SAMPLE_RESOLVER = createSampleResolver(OFFICIAL_WOOD228_PROFILE)
const _resolverCache = new WeakMap()
_resolverCache.set(OFFICIAL_WOOD228_PROFILE, DEFAULT_SAMPLE_RESOLVER)

export function getSampleResolver(trackOrProject, bankSourceOrGetter) {
 const prof = getActiveInstrumentProfile(trackOrProject)
 if (bankSourceOrGetter !== undefined) {
  return createSampleResolver(prof, bankSourceOrGetter)
 }
 if (prof === OFFICIAL_WOOD228_PROFILE) return DEFAULT_SAMPLE_RESOLVER
 let res = _resolverCache.get(prof)
 if (!res) {
  res = createSampleResolver(prof)
  _resolverCache.set(prof, res)
 }
 return res
}
