/**
 * r2: Wallet-Datei über den echten Android-Dateidialog öffnen (Bug "Datei-Import").
 *  - Android meldet .json oft als "application/octet-stream" → im Dialog alle Dateien zeigen,
 *    danach selbst prüfen: Endung .json/.txt/.kallubi, Größe ≤ 256 KB, Inhalt ist Text/JSON
 *  - Kopie im App-Cache wird nach dem Lesen gelöscht
 */
import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { withSystemDialog } from './appLock';
import { checkImportFile, IMPORT_MAX_BYTES } from './importCheck';
export { checkImportFile, IMPORT_MAX_BYTES };

export type PickedFile = { name: string; text: string } | null;

export async function pickImportFile(de: boolean | string): Promise<PickedFile> {
  // 1.0.4: Android-Dateidialog löst keine App-Wechsel-Sperre aus
  const res = await withSystemDialog('file-picker', () => DocumentPicker.getDocumentAsync({
    type: Platform.OS === 'web' ? ['application/json', '.json', 'text/plain'] : '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  }));
  if (res.canceled || !res.assets?.[0]) return null;
  const a = res.assets[0];
  checkImportFile(a.name, a.mimeType, a.size, null, de);
  let text: string;
  try {
    if (Platform.OS === 'web') {
      const f = (a as any).file as File | undefined;
      text = f ? await f.text() : await (await fetch(a.uri)).text();
    } else {
      const info = await FileSystem.getInfoAsync(a.uri);
      if (info.exists && (info as any).size > IMPORT_MAX_BYTES) checkImportFile(a.name, a.mimeType, (info as any).size, null, de);
      text = await FileSystem.readAsStringAsync(a.uri, { encoding: FileSystem.EncodingType.UTF8 });
    }
  } finally {
    if (Platform.OS !== 'web') await FileSystem.deleteAsync(a.uri, { idempotent: true }).catch(() => {});
  }
  checkImportFile(a.name, a.mimeType, a.size, text, de);
  return { name: a.name, text };
}
