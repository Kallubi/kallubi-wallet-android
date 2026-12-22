/** r4: offizieller BIP39-Testvektor (abandon … about) auf BIP44-/Exodus-Pfaden separat nachgerechnet (eigene BIP32-Implementierung mit noble, nicht @bsv/sdk). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hmac } from '@noble/hashes/hmac.js';
import { sha512, sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex, concatBytes } from '@noble/hashes/utils.js';
import { deriveAddress } from '../src/services/wallet';

const ABC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const N = secp256k1.Point.Fn.ORDER;
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58check(payload: Uint8Array): string {
  const chk = sha256(sha256(payload)).slice(0, 4);
  let n = BigInt('0x' + bytesToHex(concatBytes(payload, chk)));
  let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const b of payload) { if (b === 0) s = '1' + s; else break; }
  return s;
}
const ser32 = (i: number) => new Uint8Array([(i >>> 24) & 255, (i >>> 16) & 255, (i >>> 8) & 255, i & 255]);
function ckd(k: bigint, c: Uint8Array, i: number): [bigint, Uint8Array] {
  const kb = k.toString(16).padStart(64, '0');
  const kbytes = Uint8Array.from(Buffer.from(kb, 'hex'));
  const data = i >= 0x80000000 ? concatBytes(new Uint8Array([0]), kbytes, ser32(i)) : concatBytes(secp256k1.getPublicKey(kbytes, true), ser32(i));
  const I = hmac(sha512, c, data);
  const il = BigInt('0x' + bytesToHex(I.slice(0, 32)));
  return [(il + k) % N, I.slice(32)];
}
function addr(mnemonic: string, path: string): string {
  const seed = pbkdf2(sha512, new TextEncoder().encode(mnemonic.normalize('NFKD')), new TextEncoder().encode('mnemonic'), { c: 2048, dkLen: 64 });
  const I = hmac(sha512, new TextEncoder().encode('Bitcoin seed'), seed);
  let k = BigInt('0x' + bytesToHex(I.slice(0, 32)));
  let c = I.slice(32);
  for (const seg of path.split('/').slice(1)) {
    const h = seg.endsWith("'");
    const idx = parseInt(h ? seg.slice(0, -1) : seg, 10) + (h ? 0x80000000 : 0);
    [k, c] = ckd(k, c, idx);
  }
  const pub = secp256k1.getPublicKey(Uint8Array.from(Buffer.from(k.toString(16).padStart(64, '0'), 'hex')), true);
  return b58check(concatBytes(new Uint8Array([0]), ripemd160(sha256(pub))));
}

test('BIP39-Vektor auf Exodus-BSV m/44\'/236\'/0\'/0/0 und weitere Pfade: App = unabhängige BIP32-Rechnung', () => {
  for (const p of ["m/44'/236'/0'/0/0", "m/44'/236'/0'/0/1", "m/44'/236'/0'/1/0", "m/44'/236'/1'/0/0", "m/44'/0'/0'/0/0", "m/44'/145'/0'/0/0", "m/0'/0/0", "m/44'/0/0/0"]) {
    assert.equal(deriveAddress(ABC, p), addr(ABC, p), p);
  }
  // Der bekannte BIP44-coin-0-Vektor stimmt auch mit der unabhängigen Rechnung überein (Plausibilität der Testhilfe)
  assert.equal(addr(ABC, "m/44'/0'/0'/0/0"), '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA');
  assert.equal(addr(ABC, "m/44'/236'/0'/0/0"), '1K6LZdwpKT5XkEZo2T2kW197aMXYbYMc4f');
});
