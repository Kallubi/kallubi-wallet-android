import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { pbkdf2, pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { scrypt, scryptAsync } from '@noble/hashes/scrypt.js';
import { gcm } from '@noble/ciphers/aes.js';
import { PrivateKey } from '@bsv/sdk';
import { isValidSecret } from './wallet';
import { noteActivity } from './activity';

const ITERATIONS = 50000; // nur noch für das Lesen alter v3-Dateien und alter PIN-Blobs (PBKDF2); neu wird scrypt geschrieben
/** v4 (neu): scrypt, wie die Desktop-Wallet (N=2^15, r=8, p=1). Die Parameter stehen in der Datei und werden beim Lesen streng begrenzt. */
export const SCRYPT_LOG2N = 15;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_LOG2N_MIN = 14;
const SCRYPT_LOG2N_MAX = 17; // 128 MB – höher akzeptiert die App nicht (Schutz vor Speicherbomben in fremden Dateien)
const KEY_LEN = 32;
const SALT_LEN = 16;
const IV_LEN = 12;

function randomBytes(n: number): Uint8Array {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return a;
}

function deriveKey(password: string, salt: Uint8Array): Uint8Array {
  return pbkdf2(sha256, utf8ToBytes(password), salt, { c: ITERATIONS, dkLen: KEY_LEN });
}

function scryptKey(password: string, salt: Uint8Array, log2n: number, r: number, p: number): Uint8Array {
  return scrypt(utf8ToBytes(password), salt, { N: 2 ** log2n, r, p, dkLen: KEY_LEN });
}

/**
 * UI-Fix 2.12. (Geräte-Fund): scrypt lief SYNCHRON im JS-Faden – auf dem Gerät mehrere Sekunden, in denen
 * KEIN Knopf, kein Zurück und kein Ladekreis reagierte (Sicherung „tot“, PIN langsam, App hing).
 * Die Async-Fassung rechnet GENAU dasselbe (gleiche Parameter, gleiches Ergebnis, gleiche Sicherheit),
 * gibt aber alle ~40 ms den JS-Faden kurz frei, damit die Oberfläche weiter reagiert.
 */
export const KDF_ASYNC_TICK_MS = 40;

/**
 * R3 (Karl-OK 3.12.): nativer Weg (Android: Modul „KallubiKdf“, Bouncy Castle, Hintergrund-Faden). Gleiche Parameter,
 * bit-gleiches Ergebnis (Differenztest). Vor der ersten Nutzung Selbsttest mit festen Prüfwerten. Fehlt das Modul,
 * schlägt der Selbsttest fehl oder wirft der native Aufruf, rechnet die App wie bisher mit noble (async).
 */
export type NativeKdf = {
  // Karl-OK B5: Bytes statt Hex-Text über die Brücke (kein unveränderlicher String mit Passwort/Schlüssel)
  scrypt(pw: Uint8Array, salt: Uint8Array, log2n: number, r: number, p: number, dkLen: number): Promise<Uint8Array>;
  pbkdf2Sha256(pw: Uint8Array, salt: Uint8Array, iterations: number, dkLen: number): Promise<Uint8Array>;
};
/** Karl-OK B7: Zeitlimit für einen nativen Aufruf; danach rechnet noble (gleiches Ergebnis) und der native Weg bleibt für diese Sitzung aus. */
export const NATIVE_KDF_TIMEOUT_MS = 60_000;
export const NATIVE_SELFTEST_TIMEOUT_MS = 15_000;
const kdfTimeouts = { call: NATIVE_KDF_TIMEOUT_MS, selftest: NATIVE_SELFTEST_TIMEOUT_MS };
/** Nur für Tests: kürzere Zeitlimits. */
export function setKdfTimeoutsForTest(o: { call?: number; selftest?: number } | null): void {
  kdfTimeouts.call = o?.call ?? NATIVE_KDF_TIMEOUT_MS; kdfTimeouts.selftest = o?.selftest ?? NATIVE_SELFTEST_TIMEOUT_MS;
}
/** Karl-OK B7: die Auto-Sperre pausiert je Ableitung höchstens so lange. */
export const KDF_PAUSE_MAX_MS = 3 * 60_000;
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error('KDF_TIMEOUT')), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
}
function isKey(v: unknown, len: number): v is Uint8Array {
  return v instanceof Uint8Array && v.length === len;
}
let nativeKdf: NativeKdf | null = null;
let nativeState: 'none' | 'untested' | 'ok' | 'off' = 'none';
let selfTest: Promise<boolean> | null = null;
/** Für Messung/Tests: wie oft welcher Weg gerechnet hat. */
export const kdfStats = { native: 0, noble: 0, nativeErrors: 0 };
export function setNativeKdf(impl: NativeKdf | null): void {
  nativeKdf = impl; nativeState = impl ? 'untested' : 'none'; selfTest = null;
}
export function nativeKdfState(): 'none' | 'untested' | 'ok' | 'off' { return nativeState; }
/** Karl-OK B7: nach einem Zeitlimit bleibt der native Weg aus (noble rechnet, gleiches Ergebnis). */
function nativeOff(): void { if (nativeKdf) nativeState = 'off'; }

const KAT_PW = utf8ToBytes('kallubi-selftest-ä€');
const KAT_SALT = Uint8Array.from({ length: 16 }, (_, i) => i);
const KAT_SCRYPT = '42bb923590b658842956c08e285b9c99faa30e229d8c89dc6f22ba82db12aa19'; // N=2^10, r=8, p=1, 32 Byte (node:crypto und noble gleich)
const KAT_PBKDF2 = '74d1ccfd92ba502c34fe5e25295e70051f27d2f67b3d161ef1399514c44ac9a5'; // PBKDF2-SHA256, 1000 Runden, 32 Byte

async function nativeReady(): Promise<NativeKdf | null> {
  if (!nativeKdf || nativeState === 'off' || nativeState === 'none') return null;
  if (nativeState === 'ok') return nativeKdf;
  const impl = nativeKdf;
  selfTest ??= (async () => {
    try {
      const p1 = KAT_PW.slice(), p2 = KAT_PW.slice(); // Kopien (die feste Prüf-Eingabe bleibt unverändert), danach genullt
      const a = await withTimeout(impl.scrypt(p1, KAT_SALT.slice(), 10, 8, 1, 32), kdfTimeouts.selftest).finally(() => p1.fill(0));
      const b = await withTimeout(impl.pbkdf2Sha256(p2, KAT_SALT.slice(), 1000, 32), kdfTimeouts.selftest).finally(() => p2.fill(0));
      return isKey(a, 32) && isKey(b, 32) && bytesToHex(a) === KAT_SCRYPT && bytesToHex(b) === KAT_PBKDF2;
    } catch { return false; }
  })();
  const ok = await selfTest;
  if (nativeKdf !== impl) return nativeReady();
  nativeState = ok ? 'ok' : 'off';
  return ok ? impl : null;
}

/**
 * R3 (Punkt 3): Auto-Sperre pausiert, solange eine Ableitung läuft (auf langsamen Geräten sperrte sie sonst mitten in
 * „Jetzt sichern“). Nur der Untätigkeits-Zähler pausiert; Sperre beim Wechsel in den Hintergrund bleibt unverändert.
 */
// Karl-OK B7: je Ableitung höchstens KDF_PAUSE_MAX_MS Pause – hängt ein Aufruf, läuft die Auto-Sperre danach wieder normal
const kdfStarts = new Map<number, number>();
let kdfSeq = 0;
export function kdfRunning(now = Date.now()): boolean {
  for (const t0 of kdfStarts.values()) if (now - t0 < KDF_PAUSE_MAX_MS) return true;
  return false;
}
async function busy<T>(f: () => Promise<T>): Promise<T> {
  const id = ++kdfSeq;
  kdfStarts.set(id, Date.now());
  try { return await f(); } finally { kdfStarts.delete(id); noteActivity(); }
}

/** scrypt (32 Byte) – nativ wenn verfügbar und geprüft, sonst noble-async. Ergebnis in beiden Fällen identisch. */
export function scryptBytesAsync(pw: Uint8Array, salt: Uint8Array, log2n: number, r: number, p: number, dkLen = KEY_LEN): Promise<Uint8Array> {
  return busy(() => scryptInner(pw, salt, log2n, r, p, dkLen));
}
async function scryptInner(pw: Uint8Array, salt: Uint8Array, log2n: number, r: number, p: number, dkLen: number): Promise<Uint8Array> {
  const n = await nativeReady();
  if (n && dkLen === 32 && r === 8 && p === 1 && log2n >= 10 && log2n <= 17 && salt.length <= 64 && pw.length <= 4096) {
    try {
      const k: unknown = await withTimeout(n.scrypt(pw, salt, log2n, r, p, dkLen), kdfTimeouts.call);
      if (isKey(k, dkLen)) { kdfStats.native++; return k; }
      if (k instanceof Uint8Array) k.fill(0);
    } catch (e) { if (e instanceof Error && e.message === 'KDF_TIMEOUT') nativeOff(); /* unten noble */ }
    kdfStats.nativeErrors++;
  }
  kdfStats.noble++;
  return scryptAsync(pw, salt, { N: 2 ** log2n, r, p, dkLen, asyncTick: KDF_ASYNC_TICK_MS });
}
function pbkdf2BytesAsync(pw: Uint8Array, salt: Uint8Array, c: number): Promise<Uint8Array> {
  return busy(() => pbkdf2Inner(pw, salt, c));
}
async function pbkdf2Inner(pw: Uint8Array, salt: Uint8Array, c: number): Promise<Uint8Array> {
  const n = await nativeReady();
  if (n && salt.length <= 64 && pw.length <= 4096) {
    try {
      const k: unknown = await withTimeout(n.pbkdf2Sha256(pw, salt, c, KEY_LEN), kdfTimeouts.call);
      if (isKey(k, KEY_LEN)) { kdfStats.native++; return k; }
      if (k instanceof Uint8Array) k.fill(0);
    } catch (e) { if (e instanceof Error && e.message === 'KDF_TIMEOUT') nativeOff(); /* unten noble */ }
    kdfStats.nativeErrors++;
  }
  kdfStats.noble++;
  return pbkdf2Async(sha256, pw, salt, { c, dkLen: KEY_LEN, asyncTick: KDF_ASYNC_TICK_MS });
}
// Karl-OK B5: Passwort-Bytes nach der Ableitung nullen (JS-Seite; die native Kopie nullt KallubiKdfModule)
async function scryptKeyAsync(password: string, salt: Uint8Array, log2n: number, r: number, p: number): Promise<Uint8Array> {
  const pw = utf8ToBytes(password);
  try { return await scryptBytesAsync(pw, salt, log2n, r, p); } finally { pw.fill(0); }
}
async function deriveKeyAsync(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const pw = utf8ToBytes(password);
  try { return await pbkdf2BytesAsync(pw, salt, ITERATIONS); } finally { pw.fill(0); }
}

/**
 * Verschlüsseln. Standard: v4 (scrypt + AES-GCM, N=2^15, r=8, p=1) – auch für neue PIN-Datensätze.
 * `kdf: 'pbkdf2'` schreibt weiter v3, nur damit Tests und der Migrationspfad alte Blobs erzeugen können.
 */
export function encryptSeed(mnemonic: string, password: string, kdf: 'scrypt' | 'pbkdf2' = 'scrypt'): string {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const data = utf8ToBytes(mnemonic);
  if (kdf === 'pbkdf2') {
    const key3 = deriveKey(password, salt);
    let ct: Uint8Array;
    try { ct = gcm(key3, iv).encrypt(data); } finally { key3.fill(0); data.fill(0); }
    return ['v3', bytesToHex(salt), bytesToHex(iv), bytesToHex(ct)].join(':');
  }
  const key = scryptKey(password, salt, SCRYPT_LOG2N, SCRYPT_R, SCRYPT_P);
  let ct: Uint8Array;
  try { ct = gcm(key, iv).encrypt(data); } finally { key.fill(0); data.fill(0); } // r10: Schlüssel-/Klartext-Puffer sofort überschreiben (Uint8Array lässt sich wirklich nullen)
  return ['v4', String(SCRYPT_LOG2N), String(SCRYPT_R), String(SCRYPT_P), bytesToHex(salt), bytesToHex(iv), bytesToHex(ct)].join(':');
}

/** Wie encryptSeed (v4, gleiches Format), aber ohne den JS-Faden zu blockieren. Für alle App-Abläufe. */
export async function encryptSeedAsync(mnemonic: string, password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = await scryptKeyAsync(password, salt, SCRYPT_LOG2N, SCRYPT_R, SCRYPT_P);
  const data = utf8ToBytes(mnemonic);
  let ct: Uint8Array;
  try { ct = gcm(key, iv).encrypt(data); } finally { key.fill(0); data.fill(0); }
  return ['v4', String(SCRYPT_LOG2N), String(SCRYPT_R), String(SCRYPT_P), bytesToHex(salt), bytesToHex(iv), bytesToHex(ct)].join(':');
}

const HEX = /^(?:[0-9a-f]{2})+$/i;
const badFormat = () => new Error('Ungültiges Wallet-Format');
/** r4 (Runde 3): streng – Hex-Felder gerade Länge, Salz 16 Byte, IV 12 Byte, Chiffretext ≥ GCM-Tag (16 Byte) und begrenzt. Kein „Falsches Passwort“ für kaputte Dateien. */
function strictFields(salt: string, iv: string, ct: string): [Uint8Array, Uint8Array, Uint8Array] {
  if (!HEX.test(salt) || salt.length !== SALT_LEN * 2 || !HEX.test(iv) || iv.length !== IV_LEN * 2 || !HEX.test(ct) || ct.length < 32 || ct.length > 8192) throw badFormat();
  return [hexToBytes(salt), hexToBytes(iv), hexToBytes(ct)];
}

type Parsed = { kind: 'v2' } | { kind: 'v4'; log2n: number; r: number; p: number; salt: Uint8Array; iv: Uint8Array; ct: Uint8Array } | { kind: 'v3'; salt: Uint8Array; iv: Uint8Array; ct: Uint8Array };

/** Format streng prüfen (gleiche Regeln für sync und async). */
function parsePayload(payload: string, password: string): Parsed {
  if (typeof payload !== 'string' || typeof password !== 'string') throw badFormat();
  const parts = payload.split(':');
  if (parts[0] === 'v2') return { kind: 'v2' };
  if (parts[0] === 'v4' && parts.length === 7) {
    const log2n = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
    if (!Number.isInteger(log2n) || log2n < SCRYPT_LOG2N_MIN || log2n > SCRYPT_LOG2N_MAX || r !== SCRYPT_R || p !== SCRYPT_P) {
      throw new Error('Ungültiges Wallet-Format');
    }
    const [salt, iv, ct] = strictFields(parts[4], parts[5], parts[6]);
    return { kind: 'v4', log2n, r, p, salt, iv, ct };
  }
  if (parts[0] === 'v3' && parts.length === 4) {
    const [salt, iv, ct] = strictFields(parts[1], parts[2], parts[3]);
    return { kind: 'v3', salt, iv, ct };
  }
  throw new Error('Ungültiges Wallet-Format');
}

function finishDecrypt(key: Uint8Array, iv: Uint8Array, ct: Uint8Array): string {
  let plain: Uint8Array;
  try {
    plain = gcm(key, iv).decrypt(ct);
  } catch {
    throw new Error('Falsches Passwort');
  } finally {
    key.fill(0); // r10: Schlüssel-Puffer überschreiben
  }
  const text = new TextDecoder().decode(plain);
  plain.fill(0);
  return text;
}

export function decryptSeed(payload: string, password: string): string {
  const d = parsePayload(payload, password);
  if (d.kind === 'v2') return decryptV2(payload, password);
  const key = d.kind === 'v4' ? scryptKey(password, d.salt, d.log2n, d.r, d.p) : deriveKey(password, d.salt);
  return finishDecrypt(key, d.iv, d.ct);
}

/** Wie decryptSeed (gleiche Prüfungen, gleiches Ergebnis), aber ohne den JS-Faden zu blockieren. Für alle App-Abläufe. */
export async function decryptSeedAsync(payload: string, password: string): Promise<string> {
  const d = parsePayload(payload, password);
  if (d.kind === 'v2') return decryptV2(payload, password);
  const key = d.kind === 'v4' ? await scryptKeyAsync(password, d.salt, d.log2n, d.r, d.p) : await deriveKeyAsync(password, d.salt);
  return finishDecrypt(key, d.iv, d.ct);
}

/** true, wenn der Datensatz noch mit dem schwächeren alten Verfahren (v2/v3) liegt → nach erfolgreichem Entsperren auf v4 umschlüsseln. */
export function needsKdfUpgrade(payload: string): boolean {
  return typeof payload === 'string' && (payload.startsWith('v2:') || payload.startsWith('v3:'));
}

/** true, wenn der Datensatz noch im alten, schwachen v2-Format vorliegt. */
export function isLegacyV2(payload: string): boolean {
  return typeof payload === 'string' && payload.startsWith('v2:');
}

export function isKeyString(s: string): boolean {
  const raw = s.trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return true;
  if (!/^[5KLc9][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(raw)) return false; // r10: auch Testnet-WIF (c…/9…), wie Desktop
  try {
    PrivateKey.fromWif(raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * Prüft, ob ein entschlüsselter Text wirklich ein Wallet-Geheimnis ist
 * (gültige Seed-Wörter mit Prüfsumme oder gültiger Schlüssel).
 * Beim alten v2-Format ist das die EINZIGE Möglichkeit, ein falsches Passwort zu erkennen.
 */
export function isValidSecretPlaintext(plain: string): boolean {
  let candidate = plain;
  try {
    const j = JSON.parse(plain);
    if (j && typeof j === 'object') {
      if (typeof j.mnemonic !== 'string') return false;
      if (j.passphrase != null && typeof j.passphrase !== 'string') return false;
      candidate = j.mnemonic;
    }
  } catch {
    /* kein JSON -> roher Seed/Schlüssel */
  }
  return isValidSecret(candidate) || isKeyString(candidate); // r23: auch „electrum:“-Geheimnis
}

function decryptV2(payload: string, password: string): string {
  const parts = payload.split(':');
  if (parts[0] !== 'v2' || parts.length !== 3) {
    throw new Error('Altes Wallet-Format');
  }
  if (!HEX.test(parts[1]) || parts[1].length > 128 || !HEX.test(parts[2]) || parts[2].length > 8192) throw badFormat();
  const salt = hexToBytes(parts[1]);
  const ct = hexToBytes(parts[2]);
  const keystream = deriveKeystreamV2(password, salt, ct.length);
  const plain = new Uint8Array(ct.length);
  for (let i = 0; i < ct.length; i++) plain[i] = ct[i] ^ keystream[i % keystream.length];
  const text = new TextDecoder().decode(plain);
  // Fix 6: v2 hat keine Integritätsprüfung – ohne diese Kontrolle kam bei falschem
  // Passwort einfach Datenmüll heraus. Jetzt: Inhalt muss ein gültiger Seed/Schlüssel sein.
  if (!isValidSecretPlaintext(text)) throw new Error('Falsches Passwort');
  return text;
}

/** Nur für Tests: altes v2-Format erzeugen (die App selbst schreibt nie mehr v2). */
export function encryptV2ForTest(plain: string, password: string, salt: Uint8Array): string {
  const data = utf8ToBytes(plain);
  const ks = deriveKeystreamV2(password, salt, data.length);
  const ct = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) ct[i] = data[i] ^ ks[i % ks.length];
  return ['v2', bytesToHex(salt), bytesToHex(ct)].join(':');
}

function deriveKeystreamV2(password: string, salt: Uint8Array, len: number): Uint8Array {
  const out = new Uint8Array(len);
  let block = 0;
  let offset = 0;
  const pw = utf8ToBytes(password);
  while (offset < len) {
    const input = new Uint8Array(salt.length + 4 + pw.length);
    input.set(salt, 0);
    input[salt.length] = (block >> 24) & 255;
    input[salt.length + 1] = (block >> 16) & 255;
    input[salt.length + 2] = (block >> 8) & 255;
    input[salt.length + 3] = block & 255;
    input.set(pw, salt.length + 4);
    const h = sha256(input);
    const n = Math.min(32, len - offset);
    out.set(h.slice(0, n), offset);
    offset += n;
    block += 1;
  }
  return out;
}
