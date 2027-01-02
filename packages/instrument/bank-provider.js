// Explicit BankProvider seam (pure zero-DOM).
// Supplies the active sample bank dictionary to ESM engine/audio modules
// without relying on an implicit bare global `bank`.

let _bankOverride = null;
let _bankGetter = null;
let _bankIdSeq = 0;
let _bankEpoch = 0;
const _bankIds = new WeakMap();

function idForBank(b) {
 if (!b || (typeof b !== 'object' && typeof b !== 'function')) return 'b0';
 let id = _bankIds.get(b);
 if (!id) {
  id = 'b' + (++_bankIdSeq);
  _bankIds.set(b, id);
 }
 return id;
}

export const bankProvider = {
 getBank() {
  if (_bankOverride) return _bankOverride;
  if (typeof _bankGetter === 'function') {
   const b = _bankGetter();
   if (b) return b;
  }
  if (typeof globalThis !== 'undefined' && globalThis.bank) return globalThis.bank;
  return null;
 },
 getBankToken(bankObj) {
  const b = bankObj !== undefined ? bankObj : this.getBank();
  return idForBank(b) + '#' + _bankEpoch;
 },
 getEpoch() {
  return _bankEpoch;
 },
 invalidate() {
  _bankEpoch++;
  return _bankEpoch;
 },
 setBank(b) {
  _bankOverride = b || null;
  _bankEpoch++;
 },
 setGetter(fn) {
  _bankGetter = typeof fn === 'function' ? fn : null;
  _bankEpoch++;
 },
 runWithBank(b, fn) {
  const prevOverride = _bankOverride;
  _bankOverride = b || null;
  try {
   return fn();
  } finally {
   _bankOverride = prevOverride;
  }
 },
 get(id) {
  const b = this.getBank();
  return b ? b[id] : undefined;
 },
};

export function getBank() {
 return bankProvider.getBank() || {};
}
