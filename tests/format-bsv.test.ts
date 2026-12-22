/** Anzeigeformat BSV wie Desktop: DE Komma/Punkt-Tausender, EN Punkt; 8 Nachkommastellen. Nur Anzeige. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatBsvDisplay, satsToBsvStr } from '../src/services/bsvAmount';

const root = path.resolve(__dirname, '..');

test('formatBsvDisplay: DE Komma, EN Punkt, immer 8 Nachkommastellen', () => {
  assert.equal(formatBsvDisplay(40_000_000, 'DE'), '0,40000000');
  assert.equal(formatBsvDisplay(40_000_000, 'de'), '0,40000000');
  assert.equal(formatBsvDisplay(40_000_000, 'EN'), '0.40000000');
  assert.equal(formatBsvDisplay(14_845_678, 'DE'), '0,14845678');
  assert.equal(formatBsvDisplay(14_845_678, 'EN'), '0.14845678');
  assert.equal(formatBsvDisplay(52_000_000, 'DE'), '0,52000000');
  assert.equal(formatBsvDisplay(52_000_000, 'EN'), '0.52000000');
  assert.equal(formatBsvDisplay(1, 'DE'), '0,00000001');
  assert.equal(formatBsvDisplay(1, 'EN'), '0.00000001');
});

test('formatBsvDisplay: 0 und große Beträge mit Tausendertrenner', () => {
  assert.equal(formatBsvDisplay(0, 'DE'), '0,00000000');
  assert.equal(formatBsvDisplay(0, 'EN'), '0.00000000');
  assert.equal(formatBsvDisplay(123_400_000_000, 'DE'), '1.234,00000000');
  assert.equal(formatBsvDisplay(123_400_000_000, 'EN'), '1,234.00000000');
  assert.equal(formatBsvDisplay(2_100_000_000_000_000, 'DE'), '21.000.000,00000000');
  assert.equal(formatBsvDisplay(2_100_000_000_000_000, 'EN'), '21,000,000.00000000');
  assert.equal(formatBsvDisplay(-5_000_226, 'DE'), '−0,05000226');
  assert.equal(formatBsvDisplay(-5_000_226, 'EN'), '−0.05000226');
});

test('formatBsvDisplay: keine Rundung, interne Sats unverändert (1 Sat genau, kein toFixed-Gleitkomma)', () => {
  assert.equal(formatBsvDisplay(3, 'EN'), '0.00000003');
  assert.equal(formatBsvDisplay(99_999_999, 'DE'), '0,99999999');
  assert.equal(formatBsvDisplay(100_000_000, 'DE'), '1,00000000');
});

test('satsToBsvStr bleibt maschinenlesbar mit Punkt (API/Tausch, keine Locale)', () => {
  assert.equal(satsToBsvStr(12345), '0.00012345');
  assert.equal(satsToBsvStr(100_000_000), '1');
});

test('app.json: Anzeigename Kallubi Wallet; Package, Slug, Scheme, versionCode unverändert', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  assert.equal(app.expo.name, 'Kallubi Wallet');
  assert.equal(app.expo.android.package, 'de.kallubi.wallet');
  assert.equal(app.expo.android.versionCode, 10523); // 11.12.2026 Tastatur schliesst nach Handlungen (10510: App-Wechsel-Sperre + Sicherung): Version bleibt 1.0.4, Build-Nummer +1 (über 10509)
  assert.equal(app.expo.slug, 'kallubi-bsv-wallet');
  assert.equal(app.expo.scheme, 'kallubibsvwallet');
  assert.equal(app.expo.version, '1.0.5');
});

test('Sichtbare BSV-Anzeige nutzt formatBsvDisplay; Eingabefelder und CSV bleiben Punkt-Format', () => {
  const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  for (const f of [
    'src/components/Money.tsx',
    'src/app/(tabs)/overview.tsx',
    'src/app/(tabs)/send.tsx',
    'src/app/restore.tsx',
  ]) {
    assert.match(read(f), /formatBsvDisplay/, f);
  }
  const hist = read('src/app/(tabs)/history.tsx');
  assert.match(hist, /money\.bsv\(h\.valueSats\)/);
  assert.match(hist, /toFixed\(8\)/, 'CSV-Export bleibt maschinenlesbar');
  const send = read('src/app/(tabs)/send.tsx');
  // K-12 (2026-11): Max trägt die genauen sats ein (wie Desktop: über amountInputText, in USD/EUR → Wechsel auf BSV);
  // die Eingabe nimmt Punkt und Komma an (parseAmount), das Ergebnis sind immer ganze sats.
  assert.match(send, /setAmountSats\(max > 0 \? max : 0\)/);
  assert.match(send, /setAmtText\(n > 0 \? amountInputText\(n, u, rateFor\(u\), lang\) : ''\)/);
});

test('formatBsvDisplay (Zweitprüfung): fehlend/ungültig nie als 0, Bruch-sats abgeschnitten, 21 Mio. BSV', () => {
  for (const v of [null, undefined, '', NaN, Infinity, -Infinity, 'abc'] as unknown[]) {
    assert.equal(formatBsvDisplay(v as number, 'DE'), '—');
    assert.equal(formatBsvDisplay(v as number, 'EN'), '—');
  }
  assert.equal(formatBsvDisplay(0, 'DE'), '0,00000000');
  assert.equal(formatBsvDisplay(-0, 'EN'), '0.00000000');
  assert.equal(formatBsvDisplay(1.9, 'DE'), '0,00000001');
  assert.equal(formatBsvDisplay(2_100_000_000_000_000, 'DE'), '21.000.000,00000000');
  assert.equal(formatBsvDisplay(2_100_000_000_000_000, 'EN'), '21,000,000.00000000');
  assert.equal(formatBsvDisplay(-150_000, 'DE'), '−0,00150000');
});

test('Datenpfade bleiben maschinenlesbar: CSV-Export, Max-Betrag und Zahlungslink nutzen nie das Anzeigeformat', () => {
  const hist = fs.readFileSync(path.join(root, 'src/app/(tabs)/history.tsx'), 'utf8');
  assert.match(hist, /\(v \/ 1e8\)\.toFixed\(8\)/); // CSV: immer Punkt, keine Tausender
  const send = fs.readFileSync(path.join(root, 'src/app/(tabs)/send.tsx'), 'utf8');
  assert.doesNotMatch(send, /setAmount\([^)]*formatBsvDisplay/);
  const bip21 = fs.readFileSync(path.join(root, 'src/services/bip21.ts'), 'utf8');
  assert.doesNotMatch(bip21, /formatBsvDisplay/);
  const clip = fs.readFileSync(path.join(root, 'src/services/clipboard.ts'), 'utf8');
  assert.doesNotMatch(clip, /formatBsvDisplay/);
});
