/**
 * r4: Update – Laufzeit (nur Android): prüfen, laden, prüfen, Installer öffnen. Zustand für Banner + Einstellungen.
 * Nie automatisch installieren: der Installer öffnet erst nach Tipp auf „Installieren“; Android fragt dann selbst nach.
 */
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { withSystemDialog } from '@/services/appLock';
import { UPDATE_MANIFEST_URL, UPDATE_MAX_APK_BYTES, UPDATE_MAX_MANIFEST_BYTES, UPDATE_PUBKEY_HEX, UPDATE_SIG_URL } from '@/config/update';
import { b64ToBytes, checkForUpdate, shouldAutoCheck, UpdateError, UpdateManifest, verifyDownloadedApk } from '@/services/update';
import { getAutoUpdatePref, getLastUpdateCheck, getLastUpdateIssued, setLastUpdateCheck, setLastUpdateIssued } from '@/services/settings';

export type UpdatePhase = 'idle' | 'checking' | 'uptodate' | 'available' | 'downloading' | 'verifying' | 'ready' | 'error';
export type UpdateState = { phase: UpdatePhase; manifest: UpdateManifest | null; progress: number; error: unknown; dismissed: boolean };

let state: UpdateState = { phase: 'idle', manifest: null, progress: 0, error: null, dismissed: false };
const listeners = new Set<() => void>();
const set = (p: Partial<UpdateState>) => { state = { ...state, ...p }; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useUpdateState = () => useSyncExternalStore(subscribe, () => state, () => state);
export const updateSupported = () => Platform.OS === 'android';

export const installedVersionCode = (): number => Number((Constants.expoConfig as any)?.android?.versionCode) || 0;
export const installedVersionName = (): string => String(Constants.expoConfig?.version ?? '');

const APK_PATH = () => FileSystem.cacheDirectory + 'kallubi-update.apk';

async function getBytes(url: string, max: number): Promise<Uint8Array> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store', redirect: 'error' });
    // Karl-OK B4: Server erreichbar, aber (noch) keine Datei → ehrliche Meldung statt „keine Verbindung“
    if (r.status === 404) throw new UpdateError('UPDATE_NONE');
    if (!r.ok) throw new UpdateError('UPDATE_NETWORK');
    // r4 (Runde 3): zu große Antwort schon an der Kopfzeile abweisen (nicht erst nach dem Laden in den Speicher)
    const declared = Number(r.headers.get('content-length') ?? '0');
    if (Number.isFinite(declared) && declared > max) throw new UpdateError('UPDATE_MANIFEST_SIZE');
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length > max) throw new UpdateError('UPDATE_MANIFEST_SIZE');
    return buf;
  } catch (e) {
    throw e instanceof UpdateError ? e : new UpdateError('UPDATE_NETWORK');
  } finally { clearTimeout(t); }
}

/** Prüfen. manual=true: sofort (Knopf); sonst höchstens einmal je 24 h und nur, wenn die automatische Prüfung an ist. */
export async function checkNow(manual: boolean): Promise<void> {
  if (!updateSupported()) return;
  if (state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'verifying') return;
  if (!manual && !shouldAutoCheck(await getLastUpdateCheck(), Date.now(), await getAutoUpdatePref())) return;
  set({ phase: 'checking', error: null, dismissed: false });
  try {
    const r = await checkForUpdate({
      fetchManifest: () => getBytes(UPDATE_MANIFEST_URL, UPDATE_MAX_MANIFEST_BYTES),
      fetchSignature: async () => new TextDecoder().decode(await getBytes(UPDATE_SIG_URL, 256)),
      installedVersionCode: installedVersionCode(),
      pubkeyHex: UPDATE_PUBKEY_HEX,
      lastIssuedMs: await getLastUpdateIssued(),
      onAccepted: (ms) => setLastUpdateIssued(ms),
    });
    await setLastUpdateCheck(Date.now());
    set(r.status === 'available' ? { phase: 'available', manifest: r.manifest } : { phase: 'uptodate', manifest: null });
  } catch (e) {
    // Nicht-manuell: leise bleiben (kein Fehler-Banner für eine Hintergrundprüfung)
    if (manual) set({ phase: 'error', error: e }); else set({ phase: 'idle' });
  }
}

export const dismissUpdate = () => set({ dismissed: true });

const b64ToU8 = (b64: string) => b64ToBytes(b64.replace(/\s/g, ''));

/** APK laden und gegen das signierte Manifest prüfen. Bei jedem Fehler wird die Datei gelöscht. */
export async function downloadUpdate(): Promise<void> {
  const m = state.manifest;
  if (!m || !updateSupported() || (state.phase !== 'available' && state.phase !== 'error')) return;
  const path = APK_PATH();
  set({ phase: 'downloading', progress: 0, error: null });
  try {
    await FileSystem.deleteAsync(path, { idempotent: true });
    const dl = FileSystem.createDownloadResumable(m.apkUrl, path, {}, (p) => {
      if (p.totalBytesExpectedToWrite > UPDATE_MAX_APK_BYTES || p.totalBytesWritten > UPDATE_MAX_APK_BYTES) { dl.pauseAsync().catch(() => {}); return; }
      set({ progress: p.totalBytesExpectedToWrite > 0 ? p.totalBytesWritten / p.totalBytesExpectedToWrite : 0 });
    });
    const res = await dl.downloadAsync();
    if (!res || res.status !== 200) throw new UpdateError('UPDATE_NETWORK');
    set({ phase: 'verifying', progress: 1 });
    const info = await FileSystem.getInfoAsync(path);
    const size = info.exists ? Number((info as any).size) : -1;
    await verifyDownloadedApk(m, size, async (position, length) =>
      b64ToU8(await FileSystem.readAsStringAsync(path, { encoding: FileSystem.EncodingType.Base64, position, length })));
    set({ phase: 'ready' });
  } catch (e) {
    await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
    set({ phase: 'error', error: e instanceof UpdateError ? e : new UpdateError('UPDATE_NETWORK') });
  }
}

/** Android-Installer öffnen (nur nach Tipp des Nutzers und nur für die geprüfte Datei). */
export async function openInstaller(): Promise<void> {
  const m = state.manifest;
  if (state.phase !== 'ready' || !m || !updateSupported()) return;
  try {
    // r4 (Runde 3): unmittelbar vor dem Installer NOCH EINMAL Größe + SHA-256 prüfen (die Datei kann zwischen Prüfung und Tipp verändert worden sein)
    const path = APK_PATH();
    const info = await FileSystem.getInfoAsync(path);
    await verifyDownloadedApk(m, info.exists ? Number((info as any).size) : -1, async (position, length) =>
      b64ToU8(await FileSystem.readAsStringAsync(path, { encoding: FileSystem.EncodingType.Base64, position, length })));
    const uri = await FileSystem.getContentUriAsync(APK_PATH());
    // 1.0.4: Android-Paketinstallation (eigenes Update) löst keine App-Wechsel-Sperre aus
    await withSystemDialog('installer', () => IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data: uri, type: 'application/vnd.android.package-archive', flags: 1 }));
  } catch (e) {
    await FileSystem.deleteAsync(APK_PATH(), { idempotent: true }).catch(() => {});
    set({ phase: 'error', error: e instanceof UpdateError ? e : new UpdateError('UPDATE_NETWORK') });
  }
}
