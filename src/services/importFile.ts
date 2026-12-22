/**
 * Fix 5: Wallet-Datei sicher importieren.
 *
 * Vorher: Die Datei wurde nur entschlüsselt und dann 1:1 gespeichert. Eine
 * manipulierte Datei konnte eine FREMDE Adresse anzeigen lassen (Empfang an
 * Angreifer) oder eine bestehende Wallet überschreiben (gleiche id).
 *
 * Jetzt:
 *  - jedes Feld wird auf Typ/Format geprüft
 *  - die Adresse wird aus Seed + Pfad NEU berechnet und muss übereinstimmen
 *  - jede importierte Wallet bekommt eine NEUE id (überschreibt nie etwas)
 *  - altes v2-Format wird dabei gleich als v3 neu verschlüsselt
 */
import { gcm } from '@noble/ciphers/aes.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { decryptSeed, decryptSeedAsync, encryptSeed, encryptSeedAsync, needsKdfUpgrade, scryptBytesAsync } from './crypto';
import { deriveAddress } from './wallet';
import { getNetwork, Net } from './network';
import { cleanText } from './textClean';

export type ImportedWallet = {
  id: string;
  name: string;
  address: string;
  path: string;
  encryptedMnemonic: string;
  createdAt: number;
  network: Net;
  /** r22: gemerkte Pfade (Wiederherstellung über mehrere Pfade) – aus Android- UND Desktop-Sicherungen */
  knownPaths?: string[];
};

/** r22: gemerkte Pfade aus einer Datei lesen (nur gültige Pfade, max. 2000; Adressen werden später neu aus dem Seed abgeleitet). */
export function readKnownPaths(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out = v.filter((p): p is string => typeof p === 'string' && PATH_RE.test(p) && p !== 'wif');
  return Array.from(new Set(out)).slice(0, 2000);
}

/**
 * r22 (Vorschlag 6): Sicherung aus dem ANDEREN Netz klar melden (wie Desktop IMPORT_NETWORK) – vorher hieß es „Adresse passt NICHT … manipuliert?“.
 * Erkannt am Feld `network` der Datei oder daran, dass die Adresse im anderen Netz passt.
 */
function networkError(other: Net): Error {
  return Object.assign(new Error('IMPORT_NETWORK: ' + other), { code: 'IMPORT_NETWORK' });
}
function checkNetworkField(v: unknown): void {
  const cur = getNetwork();
  if ((v === 'main' || v === 'test') && v !== cur) throw networkError(v);
}
function otherNet(): Net {
  return getNetwork() === 'main' ? 'test' : 'main';
}


/* R3 (Karl-OK 3.12.): Datei-Import rechnet die Schlüssel-Ableitung jetzt im Hintergrund (wie Sicherung/Entsperren).
   Die Prüf-Logik steht nur EINMAL (Generator); sync (Tests) und async (App) führen dieselben Schritte aus. */
type KdfReq =
  | { op: 'dec'; payload: string; pw: string }
  | { op: 'enc'; plain: string; pw: string }
  | { op: 'scrypt'; pw: string; salt: Uint8Array; log2n: number };
type Steps<T> = Generator<KdfReq, T, any>;
function kdfSync(q: KdfReq): unknown {
  if (q.op === 'dec') return decryptSeed(q.payload, q.pw);
  if (q.op === 'enc') return encryptSeed(q.plain, q.pw);
  return scrypt(utf8ToBytes(q.pw), q.salt, { N: 2 ** q.log2n, r: 8, p: 1, dkLen: 32 });
}
function kdfAsync(q: KdfReq): Promise<unknown> {
  if (q.op === 'dec') return decryptSeedAsync(q.payload, q.pw);
  if (q.op === 'enc') return encryptSeedAsync(q.plain, q.pw);
  return scryptBytesAsync(utf8ToBytes(q.pw), q.salt, q.log2n, 8, 1);
}
function runSync<T>(g: Steps<T>): T {
  let r = g.next();
  while (!r.done) {
    let v: unknown;
    try { v = kdfSync(r.value); } catch (e) { r = g.throw(e); continue; }
    r = g.next(v);
  }
  return r.value;
}
async function runAsync<T>(g: Steps<T>): Promise<T> {
  let r = g.next();
  while (!r.done) {
    let v: unknown;
    try { v = await kdfAsync(r.value); } catch (e) { r = g.throw(e); continue; }
    r = g.next(v);
  }
  return r.value;
}

const PATH_RE = /^(kallubi|wif|m(\/\d{1,10}'?){0,8})$/;
const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{25,35}$/;
export const MAX_IMPORT_ENTRIES = 50;

/** Zufällige neue Wallet-id (sicherer Zufall). */
export function newWalletId(): string {
  const a = new Uint8Array(8);
  globalThis.crypto.getRandomValues(a);
  return 'w_' + Date.now().toString(36) + '_' + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function unpackSecret(raw: string): { mnemonic: string; passphrase: string } {
  try {
    const j = JSON.parse(raw);
    if (j && typeof j.mnemonic === 'string') {
      return { mnemonic: j.mnemonic, passphrase: typeof j.passphrase === 'string' ? j.passphrase : '' };
    }
  } catch {}
  return { mnemonic: raw, passphrase: '' };
}

/** Prüft EINEN Datei-Eintrag. Wirft mit verständlicher Meldung, wenn etwas nicht stimmt. */
export function validateImportEntry(raw: unknown, password: string, nowMs = Date.now()): ImportedWallet {
  return runSync(importEntrySteps(raw, password, nowMs));
}
export function validateImportEntryAsync(raw: unknown, password: string, nowMs = Date.now()): Promise<ImportedWallet> {
  return runAsync(importEntrySteps(raw, password, nowMs));
}
function* importEntrySteps(raw: unknown, password: string, nowMs: number): Steps<ImportedWallet> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Eintrag ist kein Objekt');
  const e = raw as Record<string, unknown>;
  if (typeof e.address !== 'string' || !ADDRESS_RE.test(e.address)) throw new Error('Feld "address" ungültig');
  if (typeof e.path !== 'string' || !PATH_RE.test(e.path)) throw new Error('Feld "path" ungültig');
  if (typeof e.encryptedMnemonic !== 'string' || !/^v[234]:[0-9a-f:]+$/i.test(e.encryptedMnemonic) || e.encryptedMnemonic.length > 4096) {
    throw new Error('Feld "encryptedMnemonic" ungültig');
  }
  if (e.name != null && typeof e.name !== 'string') throw new Error('Feld "name" ungültig');
  if (e.createdAt != null && (typeof e.createdAt !== 'number' || !Number.isFinite(e.createdAt))) throw new Error('Feld "createdAt" ungültig');
  if (!password) throw new Error('Passwort der Datei eingeben');

  let plain: string;
  try {
    plain = yield { op: 'dec', payload: e.encryptedMnemonic, pw: password };
  } catch {
    throw new Error('Falsches Passwort oder beschädigte Datei');
  }
  const secret = unpackSecret(plain);
  checkNetworkField(e.network);
  let derived: string;
  try {
    derived = deriveAddress(secret.mnemonic, e.path, secret.passphrase);
  } catch {
    throw new Error('Seed/Schlüssel in der Datei ist ungültig');
  }
  if (derived !== e.address) {
    let o: string | null = null;
    try { o = deriveAddress(secret.mnemonic, e.path, secret.passphrase, otherNet()); } catch { o = null; }
    if (o === e.address) throw networkError(otherNet());
    throw new Error('Adresse in der Datei passt NICHT zum Seed – Import abgelehnt (Datei manipuliert?)');
  }
  const name = cleanText(e.name, 40) || 'Import';
  const enc: string = needsKdfUpgrade(e.encryptedMnemonic) ? yield { op: 'enc', plain, pw: password } : e.encryptedMnemonic; // v2/v3 → v4 (scrypt)
  return {
    id: newWalletId(), // immer neu – überschreibt nie eine bestehende Wallet
    name,
    address: derived,
    path: e.path,
    encryptedMnemonic: enc,
    createdAt: typeof e.createdAt === 'number' ? e.createdAt : nowMs,
    network: getNetwork(), // die Adresse wurde oben für das aktive Netz neu berechnet und stimmt überein
    ...(e.path !== 'wif' && readKnownPaths(e.knownPaths).length ? { knownPaths: readKnownPaths(e.knownPaths) } : {}),
  };
}


/* ------------------------------------------------------------------ */
/* r4: Sicherungsdatei der Kallubi-DESKTOP-Wallet (scrypt + AES-GCM, getrennte Felder) lesen */
/* Desktop-Format: { v: 1|2, salt, iv, tag, data } (hex). v>=2: scrypt N=32768, sonst N=16384; r=8, p=1. */
/* Innen: { mnemonic, passphrase, wif, address, derivationMode: 'kallubi'|'bip44'|'wif', derivationPath } */
/* ------------------------------------------------------------------ */
const HEX_RE = /^[0-9a-f]+$/i;
export function isDesktopBackup(x: unknown): boolean {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const o = x as Record<string, unknown>;
  return ['salt', 'iv', 'tag', 'data'].every((k) => typeof o[k] === 'string' && HEX_RE.test(o[k] as string)) && !('encryptedMnemonic' in o);
}

export function validateDesktopBackup(raw: unknown, password: string, nowMs = Date.now()): ImportedWallet {
  return runSync(desktopSteps(raw, password, nowMs));
}
export function validateDesktopBackupAsync(raw: unknown, password: string, nowMs = Date.now()): Promise<ImportedWallet> {
  return runAsync(desktopSteps(raw, password, nowMs));
}
function* desktopSteps(raw: unknown, password: string, nowMs: number): Steps<ImportedWallet> {
  if (!isDesktopBackup(raw)) throw new Error('Eintrag ist kein Objekt');
  const o = raw as { v?: unknown; salt: string; iv: string; tag: string; data: string };
  if (!password) throw new Error('Passwort der Datei eingeben');
  if (o.data.length > 20000 || o.salt.length !== 32 || o.iv.length !== 24 || o.tag.length !== 32) throw new Error('Feld "data" ungültig');
  const v = o.v == null ? 1 : Number(o.v);
  if (v !== 1 && v !== 2) throw new Error('Unbekannte Dateiversion');
  let inner: any;
  try {
    const key: Uint8Array = yield { op: 'scrypt', pw: password, salt: hexToBytes(o.salt), log2n: v >= 2 ? 15 : 14 };
    const plain = gcm(key, hexToBytes(o.iv)).decrypt(hexToBytes(o.data + o.tag)); // noble: Ciphertext || Tag
    inner = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('Falsches Passwort oder beschädigte Datei');
  }
  if (!inner || typeof inner !== 'object') throw new Error('Datei ist kein gültiges JSON');
  const mode = inner.derivationMode;
  let path: string;
  let secret: string;
  if (mode === 'wif') {
    if (typeof inner.wif !== 'string' || !inner.wif) throw new Error('Seed/Schlüssel in der Datei ist ungültig');
    path = 'wif';
    secret = inner.wif;
  } else {
    if (typeof inner.mnemonic !== 'string' || !inner.mnemonic) throw new Error('Seed/Schlüssel in der Datei ist ungültig');
    path = mode === 'bip44' ? String(inner.derivationPath ?? '') : 'kallubi';
    if (!PATH_RE.test(path)) throw new Error('Feld "path" ungültig');
    secret = JSON.stringify({ mnemonic: inner.mnemonic, passphrase: typeof inner.passphrase === 'string' ? inner.passphrase : '' });
  }
  const s = unpackSecret(secret);
  checkNetworkField((raw as Record<string, unknown>).network);
  if (inner.network === 'main' || inner.network === 'test' || inner.network === 'testnet') checkNetworkField(inner.network === 'testnet' ? 'test' : inner.network);
  let derived: string;
  try { derived = deriveAddress(s.mnemonic, path, s.passphrase); } catch { throw new Error('Seed/Schlüssel in der Datei ist ungültig'); }
  if (typeof inner.address === 'string' && derived !== inner.address) {
    let o: string | null = null;
    try { o = deriveAddress(s.mnemonic, path, s.passphrase, otherNet()); } catch { o = null; }
    if (o === inner.address) throw networkError(otherNet());
  }
  if (typeof inner.address !== 'string' || derived !== inner.address) {
    throw new Error('Adresse in der Datei passt NICHT zum Seed (oder HD-Konto-Datei, die Android so nicht importiert) – Import abgelehnt');
  }
  const enc: string = yield { op: 'enc', plain: secret, pw: password }; // neu mit v4 (scrypt) verschlüsselt, wie alle neuen Wallets
  return {
    id: newWalletId(),
    name: 'Desktop-Import',
    address: derived,
    path,
    encryptedMnemonic: enc,
    createdAt: nowMs,
    network: getNetwork(),
    // r22 (Vorschlag 4): gemerkte Pfade der Desktop-Wallet übernehmen → voller Saldo ohne neue Seed-Suche
    ...(path !== 'wif' && readKnownPaths((raw as Record<string, unknown>).knownPaths).length ? { knownPaths: readKnownPaths((raw as Record<string, unknown>).knownPaths) } : {}),
  };
}

/**
 * Ganze Datei prüfen. Gibt die neuen Einträge zurück; Duplikate (gleiche Adresse + Pfad
 * wie eine vorhandene Wallet) werden übersprungen und gezählt.
 */
export function parseImportFile(
  text: string,
  password: string,
  existing: { address: string; path: string }[]
): { wallets: ImportedWallet[]; skipped: number } {
  return runSync(parseSteps(text, password, existing));
}
/** Wie parseImportFile, aber die Schlüssel-Ableitung läuft im Hintergrund (nativ oder noble-async). Für die App. */
export function parseImportFileAsync(
  text: string,
  password: string,
  existing: { address: string; path: string }[]
): Promise<{ wallets: ImportedWallet[]; skipped: number }> {
  return runAsync(parseSteps(text, password, existing));
}
function* parseSteps(text: string, password: string, existing: { address: string; path: string }[]): Steps<{ wallets: ImportedWallet[]; skipped: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Datei ist kein gültiges JSON');
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  if (!items.length) throw new Error('Datei ist leer');
  if (items.length > MAX_IMPORT_ENTRIES) throw new Error('Zu viele Einträge in der Datei');
  const seen = new Set(existing.map((w) => `${w.address}|${w.path}`));
  const wallets: ImportedWallet[] = [];
  let skipped = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let w: ImportedWallet;
    try {
      w = isDesktopBackup(it) ? yield* desktopSteps(it, password, Date.now()) : yield* importEntrySteps(it, password, Date.now());
    } catch (err) {
      if ((err as { code?: string })?.code === 'IMPORT_NETWORK') throw err; // r22: klare Netz-Meldung (übersetzt), nicht als „Eintrag n: …“
      throw new Error(`Eintrag ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
    const k = `${w.address}|${w.path}`;
    if (seen.has(k)) {
      skipped++;
      continue;
    }
    seen.add(k);
    wallets.push(w);
  }
  return { wallets, skipped };
}
