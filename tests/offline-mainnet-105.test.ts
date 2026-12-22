/**
 * 1.0.5 (Vorbereitung, Offline-Mainnet-Beta): Protokoll-Bündel kallubi-sign 571748b (Staub/Wechselgeld hart abgelehnt) + Texte DE/EN.
 * Der App-Schalter OFFLINE_MAINNET ist ab 1.0.5 (Test-Build) AN.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CHANGE_OUTPUT_BYTES, DUST_LIMIT_SATS, KsError, normalFeeSats, unreturnedChangeSats } from '../src/vendor/kallubi-offline/kallubi-offline';
import { OFFLINE_STRINGS, offlineErrorText } from '../src/features/offline/strings';
import { FEATURES } from '../src/config/features';

const NEW = ['CHANGE_TOO_SMALL', 'DUST_OUTPUT', 'DUST_CHANGE', 'MISSING_CHANGE'] as const;

test('1.0.5: Protokoll-Bündel ist der Stand mit Staub-/Wechselgeld-Sperre', () => {
  const js = fs.readFileSync(path.join(__dirname, '../src/vendor/kallubi-offline/kallubi-offline.js'));
  assert.equal(createHash('sha256').update(js).digest('hex'), 'b43a32f3c955a4d87bf73662ee3345e26715d3f31016b3a479000c7a873d9d25');
  assert.equal(CHANGE_OUTPUT_BYTES, 34);
  assert.equal(DUST_LIMIT_SATS, 55n);
  const bytes = 192;
  const normal = normalFeeSats(bytes + CHANGE_OUTPUT_BYTES);
  assert.ok(unreturnedChangeSats(normal + 54n, bytes) < 55n);
  assert.ok(unreturnedChangeSats(normal + 55n, bytes) >= 55n);
});

test('1.0.5: neue Codes haben Texte DE und EN und gleiche Texte wie Desktop', () => {
  const vm = require('node:vm');
  const w: { OFFLINE_STRINGS?: Record<string, [string, string]> } = {};
  const desk = path.join(__dirname, '../../desktop/offline-strings.js');
  for (const c of NEW) {
    const t = (OFFLINE_STRINGS as Record<string, readonly string[]>)['e_' + c];
    assert.ok(t && t.length === 2, c);
    assert.match(t[0], /Nichts wurde gesendet/);
    assert.match(t[1], /Nothing was sent/);
    assert.equal(offlineErrorText('DE', new KsError(c as never, 'x')), t[0]);
    assert.equal(offlineErrorText('EN', new KsError(c as never, 'x')), t[1]);
  }
  if (fs.existsSync(desk)) {
    vm.runInNewContext(fs.readFileSync(desk, 'utf8'), { window: w });
    for (const c of NEW) assert.equal(JSON.stringify((OFFLINE_STRINGS as Record<string, readonly string[]>)['e_' + c]), JSON.stringify(w.OFFLINE_STRINGS!['e_' + c]), c);
  }
});

test('1.0.5: Offline-Mainnet ist in den Standards AN', () => {
  assert.equal(FEATURES.OFFLINE_MAINNET, true);
});

test('1.0.5 M1: e_CHANGE_TOO_SMALL nennt die 54-sat-Grenze und die normale Gebühr (DE/EN)', () => {
  const t = (OFFLINE_STRINGS as Record<string, readonly string[]>).e_CHANGE_TOO_SMALL;
  assert.match(t[0], /höchstens 54 sats über der normalen Gebühr/);
  assert.match(t[1], /at most 54 sats above the normal fee/);
  assert.doesNotMatch(t[0], /Der Rest ist zu klein/);
});

test('1.0.5 N1: Senden-Ansicht zeigt Fehler nach „Vorbereiten“ direkt unter dem Knopf (wie Desktop), nicht oben', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/features/offline/OfflineScreen.tsx'), 'utf8');
  assert.match(src, /\{err && view\.n !== 'send' \? <Notice kind="danger" testID="offline-error">/);
  const form = src.slice(src.indexOf('function SendForm('));
  const btn = form.indexOf('testID="offline-prepare"');
  const notice = form.indexOf('testID="offline-error"');
  const cancel = form.indexOf("kind=\"ghost\" title={ot(lang, 'cancel')}", btn);
  assert.ok(btn > 0 && notice > btn && notice < cancel, 'Fehler-Hinweis zwischen „Vorbereiten“ und „Abbrechen“');
  assert.match(form, /<SendForm|err: string \| null/);
});
