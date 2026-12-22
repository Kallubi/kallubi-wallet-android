/**
 * 1.0.4 (versionCode 10511, Karl 11.12.2026, echtes Handy): Beim Senden blieb die Tastatur offen.
 * Nachfolgende Pruefung ALLER Bildschirme/Dialoge mit Eingabefeld: jede Handlung, die einen Dialog, einen Bestaetigungs-/Ergebnis-
 * Bildschirm, die Kamera, einen System-Dialog oder die naechste Seite oeffnet, schliesst zuerst die Tastatur (Keyboard.dismiss()).
 * Quelltext-Pruefungen der Verdrahtung (wie die uebrigen UI-Tests) + Schutz gegen Rueckschritte: keine Tastatur, die sich selbst oeffnet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..');
const src = (f: string) => fs.readFileSync(path.join(root, 'src', f), 'utf8');

/** Text ab dem Marker (die naechsten n Zeichen) – muss Keyboard.dismiss() enthalten */
function dismissNear(file: string, marker: string, n = 420) {
  const s = src(file);
  const i = s.indexOf(marker);
  assert.ok(i >= 0, file + ': Marker nicht gefunden: ' + marker);
  assert.ok(s.slice(Math.max(0, i - 90), i + n).includes('Keyboard.dismiss()'), file + ': kein Keyboard.dismiss() bei ' + marker);
}

test('Senden: Pruefen, Senden, Erfolgsbildschirm, QR-Scanner, Adressbuch, Kontakt speichern schliessen die Tastatur', () => {
  const f = 'app/(tabs)/send.tsx';
  dismissNear(f, 'const openConfirm = async () => {', 200);
  dismissNear(f, 'const doSendOnce = async () => {', 260);
  dismissNear(f, 'const openScan = async () => {', 200);
  dismissNear(f, 'onPress={() => { Keyboard.dismiss(); setBookOpen(true); }}', 80);
  dismissNear(f, "title={t('bookSave')} onPress={async () => {", 120);
  dismissNear(f, 'onDone={() => {', 80);
  // direkt vor dem Erfolgsbildschirm
  const s = src(f);
  const i = s.indexOf('setSent({ txid: res.txid');
  assert.ok(s.slice(i - 160, i).includes('Keyboard.dismiss()'), 'send: dismiss direkt vor setSent');
  assert.match(s, /import \{[^}]*\bKeyboard\b[^}]*\} from 'react-native'/);
});

test('Bestaetigung per Passwort (ReAuth): Dialog schliessen/abschicken/umschalten schliesst die Tastatur', () => {
  const f = 'components/ReAuth.tsx';
  dismissNear(f, 'const finish = useCallback((ok: boolean) => {', 160);
  dismissNear(f, 'const onPw = async () => {', 80);
  dismissNear(f, 'setUsePw((v) => !v)', 40);
});

test('Wiederherstellen, Sicherung, Seed-Kontrolle', () => {
  dismissNear('app/restore.tsx', 'const pickFile = async () => {', 120);
  dismissNear('app/restore.tsx', 'const go = async () => {', 160);
  dismissNear('app/restore.tsx', 'const open = async () => {', 80);
  dismissNear('app/restore.tsx', "title={R('back')} onPress={() => { Keyboard.dismiss();", 120);
  dismissNear('app/backup.tsx', 'testID="backup-go"', 260);
  dismissNear('app/backup.tsx', 'testID="backup-back"', 260);
  dismissNear('components/SeedBackup.tsx', 'const submitQuiz = async () => {', 140);
  dismissNear('components/SeedBackup.tsx', "onPress={() => { Keyboard.dismiss(); setStep('show')", 80);
});

test('Mehr/Sicherung/Sicherheit: alle Handlungen mit System-Dialog, Passwort-Pruefung oder Folgeseite schliessen die Tastatur', () => {
  const f = 'app/(tabs)/more.tsx';
  dismissNear(f, 'const withKdf = async', 120); // Seed anzeigen, Passwort aendern, Pfad hinzufuegen
  for (const m of ['const saveToFolder = async () => {', 'const shareFile = async () => {', 'const pickAndImport = async () => {', 'const importPasted = async () => {'])
    dismissNear(f, m, 80);
  dismissNear(f, 'disabled={deepBusy} onPress={async () => {', 80);
  dismissNear(f, "router.push('/backup')", 60);
  dismissNear('components/SettingsR4.tsx', 'const withBusy = async', 120); // PIN-Passwort, Biometrie
});

test('Empfangen, Tresor, Verlauf, Adressbuch', () => {
  dismissNear('app/(tabs)/receive.tsx', "const exportQr = async (how: 'save' | 'share') => {", 120);
  dismissNear('app/(tabs)/receive.tsx', 'setReqOpen((v) => !v)', 40);
  const tl = 'app/(tabs)/timelock.tsx';
  dismissNear(tl, 'const create = async () => {', 160);
  dismissNear(tl, 'replace(release(l, Date.now()))', 60);
  dismissNear(tl, 'replace(requestEarly(l, Date.now()))', 60);
  dismissNear(tl, 'replace(cancelEarly(l))', 60);
  dismissNear(tl, 'await replace(topUp(', 120);
  dismissNear('app/(tabs)/history.tsx', 'async function exportCsv() {', 140);
  dismissNear('app/(tabs)/history.tsx', "router.push('/(tabs)/receive')", 60);
  const co = 'app/(tabs)/contacts.tsx';
  dismissNear(co, 'testID="book-save"', 160);
  dismissNear(co, "title={t('cancel')} onPress={() => { Keyboard.dismiss();", 80);
  dismissNear(co, "title={t('bookSendTo')} onPress={() => { Keyboard.dismiss();", 80);
});

test('Kaufen (Swap): Erstellen, Bezahlen-Dialog, Senden, Coin-Auswahl, Verlauf', () => {
  const sw = 'features/swap/SwapScreen.tsx';
  dismissNear(sw, 'const create = async () => {', 200);
  dismissNear(sw, 'const preparePay = async () => {', 80);
  dismissNear(sw, 'const doPayOnce = async () => {', 140);
  dismissNear(sw, 'onPress={() => { Keyboard.dismiss(); setActiveId(h.id); }}', 60);
  const cp = 'features/swap/CoinPicker.tsx';
  dismissNear(cp, 'const close = () => {', 60);
  dismissNear(cp, 'onPress={() => { Keyboard.dismiss(); setOpen(true); }}', 60);
});

test('Start/Entsperren/Erstellen/Import und Seitenwechsel', () => {
  const ix = 'app/index.tsx';
  dismissNear(ix, 'const run = async (fn: () => Promise<void>) => {', 200);
  dismissNear(ix, 'const goList = () => {', 60);
  dismissNear(ix, "router.push('/restore')", 40);
  assert.equal((src(ix).match(/Keyboard\.dismiss\(\);\s+setScanning\(true\)/g) ?? []).length, 2, 'Auto-Scan + Scan HD');
  // Tabs: jeder Seitenwechsel (Tab, Zurueck-Pfeil, Android-Zurueck, Unterseite) schliesst die Tastatur
  const lay = src('app/(tabs)/_layout.tsx');
  assert.match(lay, /useEffect\(\(\) => \{ Keyboard\.dismiss\(\); \}, \[pathname, section\]\)/);
  dismissNear('app/(tabs)/_layout.tsx', 'testID="lock-btn"', 120);
});

test('Offline-Beta (Flag aus im Store-Build): Koppeln/Senden-Formular schliesst die Tastatur', () => {
  const f = 'features/offline/OfflineScreen.tsx';
  dismissNear(f, 'const goList = useCallback(() => {', 60);
  dismissNear(f, 'testID="offline-pair-confirm"', 140);
  const s = src(f);
  const i = s.indexOf('onPrepare(addr, sats, rate);');
  assert.ok(s.slice(i - 80, i).includes('Keyboard.dismiss()'));
});

test('Keine Rueckschritte: Tastatur oeffnet sich nie von selbst, Keyboard.dismiss() nie in Eingabe-/Fokus-Handlern', () => {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const file of walk(path.join(root, 'src')).filter((x) => /\.tsx?$/.test(x))) {
    const s = fs.readFileSync(file, 'utf8');
    const rel = path.relative(root, file);
    assert.ok(!/autoFocus/.test(s), rel + ': autoFocus gefunden');
    for (const line of s.split('\n')) {
      if (/onChangeText=|onFocus=|onLayout=|onContentSizeChange=|onScroll/.test(line)) {
        assert.ok(!/Keyboard\.dismiss\(\)/.test(line), rel + ': dismiss in Eingabe-/Fokus-/Scroll-Handler: ' + line.trim().slice(0, 90));
      }
    }
  }
  // Scroll-Fix 9.12. unveraendert: safe.tsx bleibt von dieser Runde unberuehrt (kein Keyboard.dismiss dort)
  assert.ok(!/Keyboard\.dismiss\(/.test(src('components/safe.tsx')), 'safe.tsx: kein dismiss (Scroll-Fix)');
});

test('Jede Datei mit Eingabefeld (TextInput/Field) hat Keyboard importiert und mindestens ein dismiss', () => {
  const files = ['app/(tabs)/history.tsx', 'app/(tabs)/more.tsx', 'app/(tabs)/send.tsx', 'app/index.tsx', 'app/restore.tsx', 'app/backup.tsx',
    'app/(tabs)/receive.tsx', 'app/(tabs)/timelock.tsx', 'app/(tabs)/contacts.tsx', 'components/SeedBackup.tsx', 'components/SettingsR4.tsx',
    'components/ReAuth.tsx', 'features/swap/CoinPicker.tsx', 'features/swap/SwapScreen.tsx', 'features/offline/OfflineScreen.tsx'];
  for (const f of files) {
    const s = src(f);
    assert.match(s, /import \{[^}]*\bKeyboard\b[^}]*\} from 'react-native'/, f + ': Keyboard nicht importiert');
    assert.ok(/Keyboard\.dismiss\(\)/.test(s), f + ': kein dismiss');
  }
});

test('versionCode 10523, Version 1.0.5 (Test-Build: new receive address for each payment)', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  assert.equal(app.expo.android.versionCode, 10523);
  assert.equal(app.expo.version, '1.0.5');
});
