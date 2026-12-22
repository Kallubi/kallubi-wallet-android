/**
 * 1.0.4 (Karl 11.12.2026): App-Wechsel-Sperre (wie HandCash) + aufgeräumte Seite „Sicherung“ (DE/EN).
 * Reine Logik (services/appLock.ts) mit eigener Uhr + Quelltext-Prüfungen der Verdrahtung.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EXTERNAL_GUARD_MAX_MS, createRelock, suspendAutoLock, systemDialogActive, withSystemDialog, activeSystemDialogs,
  __setClock, __resetGuards, type SystemDialog, type LockContext,
} from '../src/services/appLock';
import { saveBackupToFolder } from '../src/services/saveBackup';
import { r4, R4_TABLES } from '../src/i18n/r4';

const root = path.join(__dirname, '..');
const R = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

let now = 1_000_000;
const clock = () => now;
const fresh = () => { __resetGuards(); now = 1_000_000; __setClock(clock); return createRelock(clock); };
const ctx = (o: Partial<LockContext> = {}): LockContext => ({ hasSession: true, onboarding: false, autoLockMin: 5, ...o });
const KINDS: SystemDialog[] = ['file-picker', 'folder-save', 'share', 'camera-permission', 'biometric', 'installer'];

test('Re-Lock: entsperrte Wallet → App verlassen → sofort sperren (schon beim Wechsel in den Hintergrund)', () => {
  const r = fresh();
  assert.equal(r.onBackground(ctx()), 'lock');
  now += 1_000; // nur 1 s weg
  assert.equal(r.onActive(ctx({ hasSession: false })), 'keep'); // bereits gesperrt → nichts doppelt
});

test('Re-Lock: auch bei Auto-Sperre 1/5/15 Min. und „beim Verlassen“ (0) sperrt das Verlassen der App sofort', () => {
  for (const m of [0, 1, 5, 15]) {
    const r = fresh();
    assert.equal(r.onBackground(ctx({ autoLockMin: m })), 'lock', 'Min ' + m);
    r.onActive(ctx({ hasSession: false, autoLockMin: m }));
  }
});

test('Re-Lock: Absicherung beim Zurückkommen – Sitzung entstand erst im Hintergrund (z. B. Entsperren lief noch) → sperren', () => {
  const r = fresh();
  assert.equal(r.onBackground(ctx({ hasSession: false })), 'keep');
  now += 3_000;
  assert.equal(r.onActive(ctx({ hasSession: true })), 'lock');
});

for (const kind of KINDS) {
  test('Re-Lock: KEINE Sperre während App-eigenem System-Dialog „' + kind + '“ (zurück nach 20 s)', async () => {
    const r = fresh();
    let resolve!: () => void;
    const p = withSystemDialog(kind, () => new Promise<void>((res) => { resolve = res; }));
    assert.equal(systemDialogActive(), true);
    assert.deepEqual(activeSystemDialogs(), [kind]);
    assert.equal(r.onBackground(ctx()), 'keep');
    now += 20_000;
    resolve(); await p; // Android liefert das Ergebnis oft VOR dem Vordergrund-Ereignis
    assert.equal(systemDialogActive(), false, 'Ausnahme endet mit dem Dialog');
    assert.equal(r.onActive(ctx()), 'keep');
    // Danach gilt die Sperre wieder ganz normal
    assert.equal(r.onBackground(ctx()), 'lock');
  });
}

test('Re-Lock: Ausnahme läuft ab – Dialog länger als 2 Min. offen bzw. von dort weg gewechselt → beim Zurückkommen sperren', async () => {
  const r = fresh();
  const release = suspendAutoLock('file-picker');
  assert.equal(r.onBackground(ctx({ autoLockMin: 15 })), 'keep');
  now += EXTERNAL_GUARD_MAX_MS + 1;
  release();
  assert.equal(r.onActive(ctx({ autoLockMin: 15 })), 'lock');
});

test('Re-Lock: Ausnahme gilt höchstens so lange wie die gewählte Auto-Sperre (1 Min.)', () => {
  const r = fresh();
  const release = suspendAutoLock('share');
  r.onBackground(ctx({ autoLockMin: 1 }));
  now += 61_000; release();
  assert.equal(r.onActive(ctx({ autoLockMin: 1 })), 'lock');
});

test('Re-Lock: hängender Dialog (Promise kommt nie zurück) blockiert die Sperre nicht dauerhaft', () => {
  const r = fresh();
  suspendAutoLock('installer'); // nie freigegeben
  now += EXTERNAL_GUARD_MAX_MS + 5;
  assert.equal(systemDialogActive(), false, 'abgelaufene Ausnahme räumt sich selbst auf');
  assert.equal(r.onBackground(ctx()), 'lock');
});

test('Re-Lock: Ausnahme wird auch bei Fehler/Abbruch des Dialogs freigegeben', async () => {
  fresh();
  await assert.rejects(withSystemDialog('file-picker', async () => { throw new Error('abgebrochen'); }));
  assert.equal(systemDialogActive(), false);
  const rel = suspendAutoLock('share'); rel(); rel(); // doppelt freigeben schadet nicht
  assert.equal(systemDialogActive(), false);
});

test('Re-Lock: KEINE Endlosschleife beim Entsperren mit Biometrie (Abfrage schickt App kurz in den Hintergrund)', async () => {
  const r = fresh();
  // Sperrbildschirm: noch keine Sitzung; Biometrie-Abfrage läuft
  let ok!: () => void;
  const bio = withSystemDialog('biometric', () => new Promise<void>((res) => { ok = res; }));
  assert.equal(r.onBackground(ctx({ hasSession: false })), 'keep');
  now += 1_500; ok(); await bio;
  // Entsperren setzt die Sitzung, DANACH meldet Android „aktiv“
  assert.equal(r.onActive(ctx({ hasSession: true })), 'keep', 'nicht sofort wieder sperren');
  // auch mehrere Biometrie-Runden hintereinander (z. B. Senden-Bestätigung) sperren nicht
  for (let i = 0; i < 5; i++) {
    let done!: () => void;
    const p = withSystemDialog('biometric', () => new Promise<void>((res) => { done = res; }));
    assert.equal(r.onBackground(ctx()), 'keep');
    now += 800; done(); await p;
    assert.equal(r.onActive(ctx()), 'keep');
  }
});

test('Re-Lock: KEINE Sperre, solange es keine Wallet/PIN gibt (Erstellen, Wiederherstellen, Erststart)', () => {
  const r = fresh();
  for (let i = 0; i < 3; i++) {
    assert.equal(r.onBackground(ctx({ hasSession: false })), 'keep');
    now += 600_000;
    assert.equal(r.onActive(ctx({ hasSession: false })), 'keep');
  }
});

test('Re-Lock: Seed-Anzeige direkt nach dem Erstellen (Onboarding) – kein Sofort-Sperren, alte Zeitregel bleibt', () => {
  const r = fresh();
  assert.equal(r.onBackground(ctx({ onboarding: true, autoLockMin: 5 })), 'keep');
  now += 60_000;
  assert.equal(r.onActive(ctx({ onboarding: true, autoLockMin: 5 })), 'keep');
  r.onBackground(ctx({ onboarding: true, autoLockMin: 5 }));
  now += 5 * 60_000;
  assert.equal(r.onActive(ctx({ onboarding: true, autoLockMin: 5 })), 'lock');
});

test('Re-Lock: doppelte Hintergrund-Meldung wird ignoriert, Vordergrund ohne Hintergrund ändert nichts', () => {
  const r = fresh();
  assert.equal(r.onActive(ctx()), 'keep');
  assert.equal(r.onBackground(ctx()), 'lock');
  assert.equal(r.onBackground(ctx()), 'keep');
  assert.equal(r.state().bgAt, now);
});

test('Re-Lock: Ordner-Speichern (SAF) läuft unter der Ausnahme, danach ist sie wieder aus', async () => {
  fresh();
  const seen: boolean[] = [];
  const saf = {
    requestDirectoryPermissionsAsync: async () => { seen.push(systemDialogActive()); return { granted: true, directoryUri: 'content://x/tree/Downloads' }; },
    createFileAsync: async () => 'content://x/document/Downloads%2Fkallubi.json',
    writeAsStringAsync: async () => {},
  };
  const res = await saveBackupToFolder(saf, '[]', 'kallubi.json');
  assert.equal(res.status, 'saved');
  assert.deepEqual(seen, [true]);
  assert.equal(systemDialogActive(), false);
  const cancel = await saveBackupToFolder({ ...saf, requestDirectoryPermissionsAsync: async () => ({ granted: false }) }, '[]', 'k.json');
  assert.equal(cancel.status, 'cancelled');
  assert.equal(systemDialogActive(), false);
});

test('Re-Lock (Quelltext): JEDER App-eigene System-Dialog in src/ läuft über withSystemDialog', () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name !== 'vendor') walk(p); } else if (/\.(ts|tsx)$/.test(f.name)) files.push(p); } };
  walk(path.join(root, 'src'));
  const pats = [/Sharing\.shareAsync\(/, /DocumentPicker\.getDocumentAsync\(/, /\.requestDirectoryPermissionsAsync\(\)/, /IntentLauncher\.startActivityAsync\(/, /\brequestPermission\(\)/, /SecureStore\.(get|set)ItemAsync\(.*authOpts\(prompt\)/];
  let n = 0;
  for (const f of files) {
    R(path.relative(root, f)).split('\n').forEach((line, i) => {
      if (pats.some((p) => p.test(line))) { n++; assert.match(line, /withSystemDialog\(/, path.relative(root, f) + ':' + (i + 1)); }
    });
  }
  assert.equal(n, 11, 'gefundene Dialog-Aufrufe (3× Teilen, 2× Kamera, 3× Biometrie, Datei, Ordner, Installer): ' + n);
  for (const [f, kind] of [['src/services/bio.ts', 'biometric'], ['src/services/pickFile.ts', 'file-picker'], ['src/services/saveBackup.ts', 'folder-save'], ['src/app/(tabs)/more.tsx', 'share'], ['src/app/(tabs)/receive.tsx', 'share'], ['src/app/(tabs)/history.tsx', 'share'], ['src/app/(tabs)/send.tsx', 'camera-permission'], ['src/features/offline/QrParts.tsx', 'camera-permission'], ['src/features/update/updateRuntime.ts', 'installer']]) {
    assert.ok(R(f).includes("withSystemDialog('" + kind + "'"), f + ' → ' + kind);
  }
  assert.equal((R('src/services/bio.ts').match(/withSystemDialog\('biometric'/g) || []).length, 3, 'Biometrie: Einrichten, Umzug, Entsperren');
});

test('Re-Lock (Quelltext): WalletProvider hört IMMER auf AppState (nicht nur mit Sitzung), sperrt beim Hintergrund, merkt die Wallet', () => {
  const c = R('src/context/WalletContext.tsx');
  assert.match(c, /import \{ createRelock \} from '@\/services\/appLock';/);
  assert.match(c, /if \(st === 'background'\) \{\s*if \(relock\.current\.onBackground\(ctx\(\)\) === 'lock'\) lockForAppSwitch\(\);/);
  assert.match(c, /\} else if \(st === 'active'\) \{\s*if \(relock\.current\.onActive\(ctx\(\)\) === 'lock'\) lockForAppSwitch\(\);/);
  assert.match(c, /\}, \[lockForAppSwitch\]\);/, 'Listener hängt nicht an der Sitzung');
  assert.match(c, /sessionRef\.current = null; \/\/ sofort/);
  assert.match(c, /setRelockedId\(id\);\s*lock\(\);/);
  assert.match(c, /onboarding: !!lastWordsRef\.current/);
  assert.doesNotMatch(c, /bgSince/, 'alte 5-Minuten-Hintergrundregel entfernt');
  const idx = R('src/app/index.tsx');
  assert.match(idx, /useState<string \| null>\(\(\) => \(relockedId && wallets\.some\(\(w\) => w\.id === relockedId\) \? relockedId : null\)\)/, 'Startseite wählt die eben gesperrte Wallet vor');
  assert.match(idx, /testID="relocked-note"/);
});

test('Re-Lock (Quelltext): FLAG_SECURE bleibt aktiv (App-Vorschau im Task-Wechsler schwarz, keine Screenshots)', () => {
  const app = JSON.parse(R('app.json'));
  const plugins = JSON.stringify(app.expo.plugins);
  assert.match(plugins, /with-flag-secure/);
  assert.match(R('plugins/with-flag-secure.js'), /FLAG_SECURE/);
});

test('Re-Lock: Texte DE/EN – Sperrhinweis + Auto-Sperre-Erklärung', () => {
  assert.match(r4('DE', 'lkRelocked'), /App verlassen/);
  assert.match(r4('EN', 'lkRelocked'), /left the app/);
  const i18n = R('src/i18n/index.ts');
  assert.match(i18n, /autoLockHint: 'Sperrt die Wallet nach dieser Zeit ohne Bedienung\. Wenn du die App verlässt[^']*sperrt sie immer sofort\.'/);
  assert.match(i18n, /autoLockHint: 'Locks the wallet after this time without use\. When you leave the app[^']*it always locks right away\.'/);
});

const BS_KEYS = Object.keys(R4_TABLES.DE).filter((k) => k.startsWith('bs')) as (keyof typeof R4_TABLES.DE)[];
test('Sicherung: alle neuen Texte in DE und EN vorhanden, nicht leer, sauber (keine Doppel-Leerzeichen, keine Platzhalter)', () => {
  assert.ok(BS_KEYS.length >= 30, String(BS_KEYS.length));
  for (const k of BS_KEYS) {
    for (const L of ['DE', 'EN'] as const) {
      const v = (R4_TABLES as any)[L][k] as string;
      assert.ok(typeof v === 'string' && v.trim().length > 0, L + ' ' + k);
      assert.doesNotMatch(v, /\s{2,}|TODO|\{\w+\}|^\s|\s$/, L + ' ' + k);
    }
    if (!['bsShare'].includes(k)) assert.notEqual(R4_TABLES.EN[k], R4_TABLES.DE[k], 'EN ist übersetzt: ' + k);
  }
  // kurze Erklärzeilen (Knopf-Unterzeilen) bleiben knapp
  for (const k of ['bsFolderSub', 'bsShareSub', 'bsImpPickSub', 'bsDoSub', 'bsDownloadSub'] as const) {
    for (const L of ['DE', 'EN'] as const) assert.ok(R4_TABLES[L][k].length <= 62, L + ' ' + k + ' zu lang: ' + R4_TABLES[L][k].length);
  }
  assert.equal(R4_TABLES.EN.bsShare, 'Share');
  assert.equal(R4_TABLES.DE.bsShare, 'Teilen');
});

test('Sicherung (Quelltext): Reihenfolge Empfohlen (Seed) → Zusätzlich (Datei) → Import (eingeklappt); keine Funktion entfernt', () => {
  const m = R('src/app/(tabs)/more.tsx');
  const a = m.indexOf('testID="bs-seed"'), b = m.indexOf('testID="bs-file"'), c = m.indexOf('testID="bs-import"');
  assert.ok(a > 0 && a < b && b < c, 'Reihenfolge');
  for (const id of ['bs-do', 'reveal-pw', 'reveal-go', 'reveal-words', 'file-save-folder', 'file-share', 'file-msg', 'file-err', 'bs-import-toggle', 'import-pw', 'file-import', 'import-paste-toggle', 'import-text', 'import-text-go', 'import-err', 'import-msg']) {
    assert.ok(m.includes('testID="' + id + '"'), id);
  }
  // Funktionen unverändert verdrahtet
  assert.match(m, /await revealSeed\(pw\)/);
  assert.match(m, /saveBackupToFolder\(FileSystem\.StorageAccessFramework as any, body, backupFileName\(\), FileSystem\.EncodingType\.UTF8\)/);
  assert.match(m, /const body = backupBody\(list, session\.wallet\.id\);/);
  assert.match(m, /withSystemDialog\('share', \(\) => Sharing\.shareAsync\(path, \{ mimeType: 'application\/json'/);
  assert.match(m, /await FileSystem\.deleteAsync\(path, \{ idempotent: true \}\)/, 'Cache-Kopie wird weiter gelöscht');
  assert.match(m, /const picked = await pickImportFile\((?:de|lang)\);/);
  assert.match(m, /parseImportFileAsync\(text, passwordGuess \|\| pw, existing\)/, 'Import-Prüfung unverändert');
  assert.match(m, /router\.push\('\/backup'\)/, '„Jetzt sichern“ führt weiter zur Sicherung mit Kontrolle');
  assert.match(m, /SEED_AUTO_HIDE_MS/, 'Wörter verbergen sich weiter nach 60 s');
  // Import ist eingeklappt (ruhige Seite), Text-Einfügen nochmals eingeklappt
  assert.match(m, /const \[impOpen, setImpOpen\] = useState\(false\);/);
  assert.match(m, /const \[pasteOpen, setPasteOpen\] = useState\(false\);/);
  // Tippflächen: Zeilen mind. 56, Knöpfe/Umschalter mind. 44
  assert.match(m, /row: \{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, paddingHorizontal: 14, minHeight: 56 \}/);
  assert.match(m, /linkBtn: \{ minHeight: 44/);
  assert.match(m, /showBtn: \{ minHeight: 48/);
  // Status + „Jetzt sichern“ stehen nur noch EINMAL (in der Seed-Karte), nicht doppelt in SettingsR4
  assert.doesNotMatch(R('src/components/SettingsR4.tsx'), /testID="settings-backup"/);
});
