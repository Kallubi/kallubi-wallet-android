/** Sicherheitsrunde 5, Entscheidungen des Maintainers: kein Swap-URL-Feld, PIN-scrypt, Tippschutz, versionCode 10505 (UI-Fix 2.12.; vorher 10503), nur System-CAs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
// android/ ist das von `expo prebuild` erzeugte native Projekt (nicht im Repo). Wenn es da ist, wird es mitgeprüft;
// sonst prüfen die Tests die Quelle, aus der es erzeugt wird (app.json, plugins/).
const hasNative = fs.existsSync(path.join(root, 'android/app/build.gradle'));

test('R5b: versionCode = 10523 (1.0.5: Wallet-Wechsel zeigt nie Daten der vorigen Wallet, Konto-Suche nur mit Verlauf; davor 10520 Test-Build: Offline-Signer ausgeblendet; davor 10519 Empfangszähler nur mit Bestätigung, keine 1-sat-Münzen offline; davor 10516 wechselnde Empfangsadressen auch für Offline-Signer und Kaufen; davor 10514 auch für Kallubi-Wallets, davor 10513 wechselnde Empfangsadressen, davor 10512 Offline-Mainnet an, 10511 Tastatur schliesst nach Handlungen) (app.json + Gradle + verify-release)', () => {
  const app = JSON.parse(read('app.json'));
  assert.equal(app.expo.android.versionCode, 10523);
  assert.equal(app.expo.version, '1.0.5');
  if (hasNative) assert.match(read('android/app/build.gradle'), /versionCode 10523/);
  assert.match(read('scripts/verify-release.py'), /versionCode 10523, versionName 1\.0\.5/);
});

test('R5b: Feld für eigenen Swap-Server ist entfernt; Tausch nutzt nur SWAP_BASE', () => {
  const settings = read('src/components/SettingsR4.tsx');
  assert.doesNotMatch(settings, /settings-proxy|set-proxy|getSwapProxyPref|setSwapProxyPref|stProxy/);
  assert.doesNotMatch(read('src/services/settings.ts'), /export const getSwapProxyPref|export const setSwapProxyPref|function getSwapProxyPref|function setSwapProxyPref/);
  const screen = read('src/features/swap/SwapScreen.tsx');
  assert.doesNotMatch(screen, /getSwapProxyPref|resolveSwapBase/);
  assert.match(screen, /useState\(SWAP_BASE\)/);
  const i18n = read('src/i18n/r4.ts');
  assert.doesNotMatch(i18n, /stProxy/);
  const url = read('src/services/swapUrl.ts');
  assert.match(url, /resolveSwapBase = \(_override\?/);
  assert.doesNotMatch(url, /isAllowedProxyOverride/);
});

test('R5b: Tippschutz sitzt auf Senden- und Passwort-/PIN-Bildschirmen, nicht global', () => {
  const guard = read('src/components/touchGuard.ts');
  assert.match(guard, /useObscuredTouchGuard/);
  assert.match(guard, /KallubiTouchGuard/);
  const send = read('src/app/(tabs)/send.tsx');
  assert.match(send, /useObscuredTouchGuard\(\)/);
  const unlock = read('src/app/index.tsx');
  assert.match(unlock, /useObscuredTouchGuard\(\)/);
  const reauth = read('src/components/ReAuth.tsx');
  assert.match(reauth, /useObscuredTouchGuard\(open\)/);
  const set = read('src/components/SettingsR4.tsx');
  assert.match(set, /useObscuredTouchGuard\(section === 'security'\)/);
  const more = read('src/app/(tabs)/more.tsx');
  assert.match(more, /useObscuredTouchGuard\(section === 'security' \|\| section === 'backup'\)/);
  const rest = read('src/app/restore.tsx');
  assert.match(rest, /useObscuredTouchGuard\(\)/);
  const bak = read('src/app/backup.tsx');
  assert.match(bak, /useObscuredTouchGuard\(\)/);
  // nicht auf Überblick/Empfangen
  assert.doesNotMatch(read('src/app/(tabs)/overview.tsx'), /useObscuredTouchGuard/);
  assert.doesNotMatch(read('src/app/(tabs)/receive.tsx'), /useObscuredTouchGuard/);
});

test('R5b: natives Modul + MainActivity verwerfen verdeckte Touches; Plugin ist eingetragen', () => {
  const K = 'android/app/src/main/java/de/kallubi/wallet/';
  const src = (f: string) => (hasNative ? read(K + f) : read('plugins/with-touch-guard.js'));
  const main = src('MainActivity.kt');
  assert.match(main, /dispatchTouchEvent/);
  assert.match(main, /TouchGuard\.shouldBlock/);
  const tg = src('TouchGuard.kt');
  assert.match(tg, /FLAG_WINDOW_IS_OBSCURED/);
  assert.match(tg, /FLAG_WINDOW_IS_PARTIALLY_OBSCURED/);
  assert.match(tg, /KallubiTouchGuard/);
  const mod = src('TouchGuardModule.kt');
  assert.match(mod, /filterTouchesWhenObscured/);
  const app = src('MainApplication.kt');
  assert.match(app, /add\(TouchGuardPackage\(\)\)/);
  const json = JSON.parse(read('app.json'));
  assert.ok((json.expo.plugins as unknown[]).some((p) => String(Array.isArray(p) ? p[0] : p).includes('with-touch-guard')));
  const plugin = require('../plugins/with-touch-guard.js');
  const patched = plugin.patchMainActivity('import android.os.Bundle\nimport android.view.WindowManager\nclass MainActivity {\n  override fun getMainComponentName(): String = "main"\n}\n');
  assert.match(patched, /TouchGuard\.shouldBlock/);
  assert.match(patched, /import android.view.MotionEvent/);
});

test('R5b: Doku nennt die Grenze bei Firmen-Proxys (nur System-CAs)', () => {
  const sec = read('SECURITY.md');
  assert.match(sec, /system/i);
  assert.match(sec, /[Pp]roxy|corporate|Firmen/);
  assert.doesNotMatch(sec, /src="user"/);
});
