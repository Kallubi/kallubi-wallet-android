import { lx } from '@/i18n/lang';
/** r2: Prüfung einer Import-Datei (rein, ohne Expo – getestet in tests/import-file.test.ts). */
export const IMPORT_MAX_BYTES = 256 * 1024;
const OK_EXT = /\.(json|txt|kallubi)$/i;
const OK_MIME = /^(application\/(json|octet-stream)|text\/(plain|json))$/i;

/** Reine Prüfung (getestet): Name/Typ/Größe/Inhalt. Wirft eine verständliche Meldung. */
export function checkImportFile(name: string, mime: string | undefined, size: number | undefined, text: string | null, de: boolean | string): void {
  if (!OK_EXT.test(name || '') && !(mime && /json/i.test(mime))) {
    throw new Error(lx(typeof de === 'string' ? de : (de ? 'DE' : 'EN'), "inline.importcheck.01", ('Bitte eine Wallet-Datei (.json) wählen.'), ('Please choose a wallet file (.json).')));
  }
  if (mime && !OK_MIME.test(mime)) {
    throw new Error(lx(typeof de === 'string' ? de : (de ? 'DE' : 'EN'), "inline.importcheck.02", (`Dateityp wird nicht unterstützt (${mime}).`), (`File type not supported (${mime}).`)));
  }
  if ((size ?? 0) > IMPORT_MAX_BYTES || (text != null && text.length > IMPORT_MAX_BYTES)) {
    throw new Error(lx(typeof de === 'string' ? de : (de ? 'DE' : 'EN'), "inline.importcheck.03", ('Datei ist zu groß (max. 256 KB). Ist das wirklich eine Wallet-Datei?'), ('File is too large (max 256 KB). Is this really a wallet file?')));
  }
  if (text != null) {
    const t = text.trim();
    if (!t) throw new Error(lx(typeof de === 'string' ? de : (de ? 'DE' : 'EN'), "inline.importcheck.04", ('Datei ist leer.'), ('File is empty.')));
    if (t[0] !== '{' && t[0] !== '[') throw new Error(lx(typeof de === 'string' ? de : (de ? 'DE' : 'EN'), "inline.importcheck.05", ('Datei ist kein gültiges JSON.'), ('File is not valid JSON.')));
  }
}

