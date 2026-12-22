import { isExtraLang, xl } from '@/locales/langs';
/**
 * r4: Update-Prüfung – reine Logik (keine nativen Importe → testbar).
 *
 * Sicherheitsmodell (alles „fail closed“: bei jedem Zweifel gibt es KEIN Update):
 *  1. latest.json wird über HTTPS geholt; die detached Ed25519-Signatur (latest.json.sig, 64 Byte, Base64)
 *     wird über die ROHEN Bytes der Datei geprüft, BEVOR sie als JSON gelesen wird.
 *  2. Der öffentliche Schlüssel ist in der App festgenagelt.
 *  3. Das Manifest nennt Paketname, versionCode, APK-Adresse (nur https + festgelegter Host), SHA-256 und Größe.
 *  4. Die App lädt die APK, prüft Größe + SHA-256 und öffnet erst dann (nach Tipp des Nutzers) den Android-Installer.
 *  5. Android selbst installiert nur Pakete mit demselben Signaturzertifikat und nie mit niedrigerem versionCode.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { UPDATE_CHECK_INTERVAL_MS, UPDATE_HOST, UPDATE_MAX_APK_BYTES, UPDATE_MAX_MANIFEST_BYTES, UPDATE_PACKAGE } from '../config/update';

export type UpdateManifest = {
  package: string;
  versionCode: number;
  versionName: string;
  apkUrl: string;
  sha256: string;
  size: number;
  issuedAt: string;
  notes: { de: string; en: string };
};

export class UpdateError extends Error {
  code: string;
  constructor(code: string) { super(code); this.code = code; this.name = 'UpdateError'; }
}

export function b64ToBytes(b64: string): Uint8Array {
  const s = b64.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4 !== 0) throw new UpdateError('UPDATE_SIG_FORMAT');
  const bin = globalThis.atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Signatur über die rohen Manifest-Bytes prüfen. Wirft bei jedem Fehler. */
export function verifyManifestSignature(raw: Uint8Array, sig: Uint8Array, pubkeyHex: string): void {
  if (raw.length === 0 || raw.length > UPDATE_MAX_MANIFEST_BYTES) throw new UpdateError('UPDATE_MANIFEST_SIZE');
  if (sig.length !== 64) throw new UpdateError('UPDATE_SIG_FORMAT');
  let pk: Uint8Array;
  try { pk = hexToBytes(pubkeyHex); } catch { throw new UpdateError('UPDATE_SIG_INVALID'); }
  if (pk.length !== 32 || pk.every((b) => b === 0) || sig.every((b) => b === 0)) throw new UpdateError('UPDATE_SIG_INVALID');
  let ok = false;
  try { ok = ed25519.verify(sig, raw, pk); } catch { ok = false; }
  if (!ok) throw new UpdateError('UPDATE_SIG_INVALID');
}

/** APK-Adresse: https, festgelegter Host, kein Port/Login/Query/Fragment, Endung .apk, einfache Pfadzeichen. */
export function isAllowedApkUrl(u: string, host: string = UPDATE_HOST): boolean {
  if (typeof u !== 'string' || u.length > 300) return false;
  const m = /^https:\/\/([a-z0-9.-]+)(\/[A-Za-z0-9_\-./]+\.apk)$/.exec(u);
  if (!m) return false;
  if (m[1] !== host) return false;
  return !m[2].includes('..') && !m[2].includes('//');
}

/** JSON lesen und jedes Feld streng prüfen (erst NACH der Signaturprüfung aufrufen). */
export function parseManifest(raw: Uint8Array, installedVersionCode: number): UpdateManifest {
  let j: any;
  try { j = JSON.parse(new TextDecoder().decode(raw)); } catch { throw new UpdateError('UPDATE_MANIFEST_FORMAT'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new UpdateError('UPDATE_MANIFEST_FORMAT');
  if (j.package !== UPDATE_PACKAGE) throw new UpdateError('UPDATE_PACKAGE');
  if (!Number.isInteger(j.versionCode) || j.versionCode < 1 || j.versionCode > 2_000_000_000) throw new UpdateError('UPDATE_MANIFEST_FORMAT');
  if (typeof j.versionName !== 'string' || !/^\d{1,3}(\.\d{1,3}){1,3}([-+][A-Za-z0-9.]{1,20})?$/.test(j.versionName)) throw new UpdateError('UPDATE_MANIFEST_FORMAT');
  if (!isAllowedApkUrl(j.apkUrl)) throw new UpdateError('UPDATE_URL');
  if (typeof j.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(j.sha256)) throw new UpdateError('UPDATE_MANIFEST_FORMAT');
  if (!Number.isInteger(j.size) || j.size < 1_000_000 || j.size > UPDATE_MAX_APK_BYTES) throw new UpdateError('UPDATE_SIZE');
  if (typeof j.issuedAt !== 'string' || Number.isNaN(Date.parse(j.issuedAt))) throw new UpdateError('UPDATE_MANIFEST_FORMAT');
  const n = j.notes;
  if (!n || typeof n.de !== 'string' || typeof n.en !== 'string' || n.de.length > 1500 || n.en.length > 1500) throw new UpdateError('UPDATE_MANIFEST_FORMAT');
  void installedVersionCode;
  return { package: j.package, versionCode: j.versionCode, versionName: j.versionName, apkUrl: j.apkUrl, sha256: j.sha256, size: j.size, issuedAt: j.issuedAt, notes: { de: n.de, en: n.en } };
}

/** r4 (Runde 3): Rückgriff auf ein altes, aber echt signiertes Manifest (Rollback/Replay) und Manifeste „aus der Zukunft“ verwerfen. */
export const MAX_FUTURE_SKEW_MS = 24 * 3_600_000;
export function checkFreshness(issuedAt: string, nowMs: number, lastAcceptedIssuedMs: number | null): number {
  const t = Date.parse(issuedAt);
  if (!Number.isFinite(t) || t > nowMs + MAX_FUTURE_SKEW_MS) throw new UpdateError('UPDATE_MANIFEST_FORMAT');
  if (lastAcceptedIssuedMs != null && Number.isFinite(lastAcceptedIssuedMs) && t < lastAcceptedIssuedMs) throw new UpdateError('UPDATE_ROLLBACK');
  return t;
}

export const isNewer = (candidate: number, installed: number) => Number.isInteger(candidate) && Number.isInteger(installed) && candidate > installed;

/** Höchstens einmal je 24 h automatisch prüfen (Uhr rückwärts → nicht prüfen, bis die Zeit wieder stimmt). */
export function shouldAutoCheck(lastMs: number | null, nowMs: number, enabled = true): boolean {
  if (!enabled) return false;
  if (lastMs == null || !Number.isFinite(lastMs)) return true;
  if (lastMs > nowMs) return false;
  return nowMs - lastMs >= UPDATE_CHECK_INTERVAL_MS;
}

export type CheckResult =
  | { status: 'uptodate' }
  | { status: 'available'; manifest: UpdateManifest };

export type CheckDeps = {
  fetchManifest: () => Promise<Uint8Array>;
  fetchSignature: () => Promise<string>;
  installedVersionCode: number;
  pubkeyHex: string;
  /** r4 (Runde 3): jüngster bisher akzeptierter Ausstellungszeitpunkt (ms) – ältere Manifeste werden abgelehnt */
  lastIssuedMs?: number | null;
  now?: () => number;
  /** wird nach erfolgreicher Prüfung mit dem Ausstellungszeitpunkt aufgerufen (zum Speichern) */
  onAccepted?: (issuedMs: number) => Promise<void> | void;
};

/** Manifest + Signatur holen und prüfen. Wirft UpdateError („UPDATE_…“) bei jedem Problem. */
export async function checkForUpdate(d: CheckDeps): Promise<CheckResult> {
  const raw = await d.fetchManifest();
  const sig = b64ToBytes(await d.fetchSignature());
  verifyManifestSignature(raw, sig, d.pubkeyHex);
  const m = parseManifest(raw, d.installedVersionCode);
  const issued = checkFreshness(m.issuedAt, (d.now ?? Date.now)(), d.lastIssuedMs ?? null);
  await d.onAccepted?.(issued);
  return isNewer(m.versionCode, d.installedVersionCode) ? { status: 'available', manifest: m } : { status: 'uptodate' };
}

/** SHA-256 in Teilen (kein 57-MB-Block im Speicher). readChunk liefert Bytes ab position (höchstens length). */
export async function sha256Chunked(size: number, readChunk: (position: number, length: number) => Promise<Uint8Array>, chunk = 1024 * 1024): Promise<string> {
  const h = sha256.create();
  let pos = 0;
  while (pos < size) {
    const len = Math.min(chunk, size - pos);
    const part = await readChunk(pos, len);
    if (part.length !== len) throw new UpdateError('UPDATE_FILE_READ');
    h.update(part);
    pos += len;
  }
  return bytesToHex(h.digest());
}

/** Heruntergeladene Datei gegen das signierte Manifest prüfen. */
export async function verifyDownloadedApk(m: Pick<UpdateManifest, 'sha256' | 'size'>, actualSize: number, readChunk: (position: number, length: number) => Promise<Uint8Array>): Promise<void> {
  if (actualSize !== m.size) throw new UpdateError('UPDATE_SIZE_MISMATCH');
  const got = await sha256Chunked(m.size, readChunk);
  if (got !== m.sha256) throw new UpdateError('UPDATE_HASH_MISMATCH');
}

export function updateErrorText(de: boolean | string, e: unknown): string {
  const code = e instanceof UpdateError ? e.code : 'UPDATE_NETWORK';
  const T: Record<string, [string, string]> = {
    UPDATE_SIG_INVALID: ['Die Update-Information ist nicht echt (Signatur ungültig). Nichts wurde installiert.', 'The update information is not authentic (invalid signature). Nothing was installed.'],
    UPDATE_SIG_FORMAT: ['Die Update-Signatur ist unlesbar. Nichts wurde installiert.', 'The update signature is unreadable. Nothing was installed.'],
    UPDATE_HASH_MISMATCH: ['Die heruntergeladene Datei stimmt nicht mit der Prüfsumme überein. Sie wurde gelöscht, nichts wurde installiert.', 'The downloaded file does not match its checksum. It was deleted; nothing was installed.'],
    UPDATE_SIZE_MISMATCH: ['Die heruntergeladene Datei hat die falsche Größe. Sie wurde gelöscht, nichts wurde installiert.', 'The downloaded file has the wrong size. It was deleted; nothing was installed.'],
    UPDATE_ROLLBACK: ['Die Update-Information ist älter als eine bereits gesehene (möglicher Rollback-Versuch). Nichts wurde installiert.', 'The update information is older than one already seen (possible rollback attempt). Nothing was installed.'],
    UPDATE_NETWORK: ['Keine Verbindung zum Update-Server. Später erneut versuchen.', 'Cannot reach the update server. Try again later.'],
    UPDATE_NONE: ['Noch kein Update veröffentlicht. Du hast die neueste Version.', 'No update has been published yet. You have the latest version.'],
  };
  const t = T[code];
  // i18n-105: a language code of an additional language may be passed instead of the boolean
  if (typeof de === 'string' && isExtraLang(de)) {
    if (t) return xl(de, 'update.' + code, t[1]);
    return xl(de, 'inline.update.01', 'The update information is invalid or does not match this app. Nothing was installed.');
  }
  if (t) return de === true ? t[0] : t[1];
  return de === true ? 'Die Update-Information ist ungültig oder passt nicht zu dieser App. Nichts wurde installiert.' : 'The update information is invalid or does not match this app. Nothing was installed.';
}
