// Explicit BankProvider seam (pure zero-DOM).
// Supplies the active sample bank dictionary to ESM engine/audio modules
// without relying on an implicit bare global `bank`.

let _bankOverride = null;
let _bankGetter = null;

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
 setBank(b) {
  _bankOverride = b || null;
 },
 setGetter(fn) {
  _bankGetter = typeof fn === 'function' ? fn : null;
 },
 get(id) {
  const b = this.getBank();
  return b ? b[id] : undefined;
 },
};

export function getBank() {
 return bankProvider.getBank() || {};
}
