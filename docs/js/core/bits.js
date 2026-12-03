// Bit strings are Uint8Array of 0/1 values. enc(b) = <N>_8 || pack(b)  (BEACON.md §2).
import { concat, u64be, toB64, fromB64 } from './bytes.js';

export function pack(bits) {
  const out = new Uint8Array((bits.length + 7) >> 3);
  for (let i = 0; i < bits.length; i++) if (bits[i]) out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

export function unpack(bytes, N) {
  if (bytes.length !== (N + 7) >> 3) throw new Error('packed length does not match N');
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) out[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
  // padding bits must be zero, otherwise two encodings would map to one string
  for (let i = N; i < bytes.length * 8; i++) if ((bytes[i >> 3] >> (7 - (i & 7))) & 1) throw new Error('non-zero padding');
  return out;
}

export function enc(bits) {
  return concat(u64be(bits.length), pack(bits));
}

export function bitsToB64(bits) {
  return toB64(pack(bits));
}

export function bitsFromB64(s, N) {
  return unpack(fromB64(s), N);
}

export function bitsEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function bitsToString(bits, max = Infinity) {
  let s = '';
  const n = Math.min(bits.length, max);
  for (let i = 0; i < n; i++) s += bits[i] ? '1' : '0';
  return s;
}
