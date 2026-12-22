/**
 * r4: Wallet-Datei direkt in einen Ordner speichern (Android Storage Access Framework).
 * Reine Logik ohne native Importe (die SAF-Funktionen werden übergeben) → testbar.
 * Der Inhalt ist derselbe verschlüsselte JSON-Text wie beim Teilen; es wird nichts Unverschlüsseltes geschrieben.
 */
import { withSystemDialog } from './appLock';
import { lx } from '@/i18n/lang';

export type SafLike = {
  requestDirectoryPermissionsAsync: (initialUri?: string | null) => Promise<{ granted: boolean; directoryUri?: string }>;
  createFileAsync: (parentUri: string, fileName: string, mimeType: string) => Promise<string>;
  writeAsStringAsync: (fileUri: string, contents: string, options?: { encoding?: any }) => Promise<void>;
  /** r4 (Runde 3): optional – Zurücklesen zur Kontrolle und Aufräumen einer fehlerhaften Datei */
  readAsStringAsync?: (fileUri: string, options?: { encoding?: any }) => Promise<string>;
  deleteAsync?: (fileUri: string, options?: { idempotent?: boolean }) => Promise<void>;
};

export type SaveResult = { status: 'saved'; name: string; uri: string } | { status: 'cancelled' };

const pad = (n: number) => String(n).padStart(2, '0');

/** z. B. kallubi-wallet-2026-11-11-2305.json (lokale Zeit) – kein Wallet-Name, keine Adresse im Dateinamen. */
export function backupFileName(d: Date = new Date()): string {
  return `kallubi-wallet-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

/** Der Inhalt der Sicherungsdatei: genau die gespeicherten (verschlüsselten) Wallet-Einträge, wie beim Teilen. */
export function backupBody(list: { id: string }[], currentId: string): string {
  const mine = list.find((w) => w.id === currentId);
  return JSON.stringify(mine ? [mine] : list, null, 2);
}

/** Dateiname aus der SAF-Uri (Android kann „ (1)“ anhängen, wenn es die Datei schon gibt). */
export function nameFromUri(uri: string, fallback: string): string {
  try {
    const last = decodeURIComponent(uri).split(/[/:]/).pop() || '';
    return /^[\w .()\-]{1,120}\.(json|png|txt)$/i.test(last) ? last : fallback;
  } catch {
    return fallback;
  }
}

export async function saveBackupToFolder(saf: SafLike, body: string, fileName: string, encodingUtf8: any = 'utf8', mimeType = 'application/json'): Promise<SaveResult> {
  // 1.0.4: Android-Ordnerauswahl löst keine App-Wechsel-Sperre aus
  const perm = await withSystemDialog('folder-save', () => saf.requestDirectoryPermissionsAsync());
  if (!perm.granted || !perm.directoryUri) return { status: 'cancelled' };
  const uri = await saf.createFileAsync(perm.directoryUri, fileName, mimeType);
  try {
    await saf.writeAsStringAsync(uri, body, { encoding: encodingUtf8 });
    // r4 (Runde 3): Zurücklesen – eine abgeschnittene/leere Sicherungsdatei darf nie als „gespeichert“ gelten
    if (saf.readAsStringAsync && (mimeType === 'application/json' || mimeType === 'text/plain')) {
      const back = await saf.readAsStringAsync(uri, { encoding: encodingUtf8 });
      if (back !== body) throw new Error('SAVE_VERIFY_FAILED');
    }
  } catch (e) {
    await saf.deleteAsync?.(uri, { idempotent: true }).catch(() => {}); // kaputte Datei nicht liegen lassen
    throw e;
  }
  return { status: 'saved', name: nameFromUri(uri, fileName), uri };
}

export function saveErrorText(de: boolean | string, e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/permission|denied|EACCES|SecurityException/i.test(m)) return lx(typeof de === 'string' ? de : (de ? 'DE' : 'EN'), "inline.savebackup.01", ('Keine Berechtigung für diesen Ordner. Bitte einen anderen Ordner wählen (z. B. Downloads oder Dokumente).'), ('No permission for this folder. Please pick another folder (e.g. Downloads or Documents).'));
  return lx(typeof de === 'string' ? de : (de ? 'DE' : 'EN'), "inline.savebackup.02", ('Speichern nicht möglich. Bitte einen anderen Ordner wählen oder „Teilen“ benutzen.'), ('Could not save. Please pick another folder or use “Share”.'));
}
