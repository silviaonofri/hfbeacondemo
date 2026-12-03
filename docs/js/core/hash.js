// H = SHA-256 (lambda = 256), modelled as a random oracle in the paper.
// Domain separators: 16-byte ASCII strings, pairwise distinct (BEACON.md §2).
import { concat, utf8 } from './bytes.js';

function dom(tag) {
  const d = utf8('uhf-beacon/v2/' + tag);
  if (d.length !== 16) throw new Error('domain separator must be 16 bytes');
  return d;
}

export const DOM = Object.freeze({
  D0: dom('D0'), // seed of a skipped epoch
  D1: dom('D1'), // seed of a published epoch
  D2: dom('D2'), // value of the epoch
  HG: dom('HG'), // hash to the VDF group
  HP: dom('HP'), // hash to a prime
  G0: dom('G0'), // genesis seed
  PP: dom('PP'), // parameter identifier
});

function subtle() {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new Error('WebCrypto is not available (use https or localhost, or Node >= 19)');
  return c.subtle;
}

export async function sha256(bytes) {
  const d = await subtle().digest('SHA-256', bytes);
  return new Uint8Array(d);
}

// H(p_1 || ... || p_k)
export async function H(...parts) {
  return sha256(concat(...parts));
}
