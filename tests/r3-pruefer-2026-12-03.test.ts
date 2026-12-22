/**
 * R3 Zweit-Prüfer (BEFUNDE-R3.md) + Karls OK 3.12.: Verhaltens-Tests für A2, A3, A5, B2, B3, B5, B7, B8, B10, Punkt 6 (C5), Punkt 11 Mainnet (C6).
 * Alles offline; Seeds sind Wegwerf-Seeds nur im Speicher.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import nodeCrypto from 'node:crypto';
import { guardedPress } from '../src/components/pressGuard';
import { nextOfflineShown } from '../src/components/bannerState';
import { limitAmountInput } from '../src/services/amountInput';
import { swapAmountDecimals, refundProblem, checkAddress } from '../src/services/swap';
import { formatFiat } from '../src/services/fiat';
import { ownAddressesLocal } from '../src/services/walletFunds';
import { createMnemonic, deriveAddress } from '../src/services/wallet';
import { checkQuiz, pickQuizPositions, backupHeaderKeys } from '../src/services/seedQuiz';
import { r4 } from '../src/i18n/r4';
import { errText } from '../src/i18n/errors';
import { sw } from '../src/i18n/swap';
import {
  encryptSeedAsync, decryptSeed, setNativeKdf, nativeKdfState, kdfRunning, setKdfTimeoutsForTest, KDF_PAUSE_MAX_MS, type NativeKdf,
} from '../src/services/crypto';

const root = path.join(__dirname, '..');
const R = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));

test('A2: Doppeltipp-Sperre greift sofort (zwei synchrone Tipps → genau ein Aufruf), danach wieder frei', async () => {
  const lock = { current: false }; let calls = 0; const busy: boolean[] = [];
  let done!: () => void;
  const press = guardedPress(lock, () => { calls++; return new Promise<void>((r) => { done = r; }); }, (b) => busy.push(b));
  press(); press(); press(); // im selben Frame, bevor React neu zeichnet
  assert.equal(calls, 1, 'nur ein Aufruf');
  assert.deepEqual(busy, [true]);
  done(); await tick(); await tick();
  assert.equal(lock.current, false); assert.deepEqual(busy, [true, false]);
  press(); assert.equal(calls, 2, 'nach dem Ende wieder bedienbar');
  done(); await tick(); await tick();
  // abgelehnte Arbeit löst die Sperre auch
  const p2 = guardedPress(lock, () => Promise.reject(new Error('x')), () => {}); p2(); await tick(); await tick();
  assert.equal(lock.current, false);
  // werfender synchroner Handler löst die Sperre
  const p3 = guardedPress(lock, () => { throw new Error('sync'); }, () => {});
  assert.throws(p3, /sync/); assert.equal(lock.current, false);
  // nach dem Aushängen kein setBusy mehr
  const alive = { current: true }; const b2: boolean[] = []; let d2!: () => void;
  guardedPress({ current: false }, () => new Promise<void>((r) => { d2 = r; }), (b) => b2.push(b), alive)();
  alive.current = false; d2(); await tick(); await tick();
  assert.deepEqual(b2, [true]);
  assert.match(R('src/components/ui.tsx'), /const press = onPress \? guardedPress\(lock, onPress, setAutoBusy, alive\) : undefined;/);
});

test('A3: Kaufen begrenzt wie Desktop auf Math.min(8, Stellen der Coin) – USDT 6, BTC 8, Verkauf 8', () => {
  assert.equal(swapAmountDecimals('in', 'usdt-erc20'), 6);
  assert.equal(swapAmountDecimals('in', 'btc'), 8);
  assert.equal(swapAmountDecimals('in', 'xlm'), 7);
  assert.equal(swapAmountDecimals('in', 'eth'), 8, 'ETH 18 → höchstens 8');
  assert.equal(swapAmountDecimals('out', 'usdt-erc20'), 8, 'Verkauf: BSV-Betrag');
  assert.equal(limitAmountInput('1.12345678', swapAmountDecimals('in', 'usdt-erc20'), '', true), '1.123456');
  assert.match(R('src/features/swap/SwapScreen.tsx'), /limitAmountInput\(v, amtDec, p, true\)/);
});

// gleiche Tabelle wie Desktop tests/r3-pruefer-2026-12-03.test.js (KH.formatFiat)
const FIAT: [number, 'EUR' | 'USD', 'DE' | 'EN', string][] = [
  [1234.567, 'EUR', 'DE', '1.234,57 €'], [1234.567, 'USD', 'DE', '$1.234,57'], [1234.567, 'USD', 'EN', '$1,234.57'],
  [0.0034, 'EUR', 'DE', '0,0034 €'], [0.0034, 'USD', 'EN', '$0.0034'], [0.00001, 'EUR', 'DE', '< 0,0001 €'], [0.00001, 'USD', 'EN', '< $0.0001'],
  [0, 'USD', 'EN', '$0.00'], [0.01, 'EUR', 'DE', '0,01 €'], [-2.5, 'EUR', 'DE', '−2,50 €'],
];
test('A5: formatFiat = gleiche Tabelle wie Desktop (auch unter 1 Cent)', () => {
  for (const [v, c, l, want] of FIAT) assert.equal(formatFiat(v, c as any, l), want, `${v} ${c} ${l}`);
});

test('B2 + C6 (Punkt 11, Mainnet-Format): eigene Adressen (Empfang, Wechselgeld, weitere) im Rückerstattungsfeld abgelehnt – nur Eingabe', async () => {
  const S = createMnemonic(12); // Wegwerf
  const P = "m/44'/0'/0'/0/0";
  const addr = deriveAddress(S, P, '', 'main');
  const ctx = { mnemonic: S, passphrase: '', path: P, address: addr, net: 'main' as const };
  const mine = await ownAddressesLocal(ctx);
  const chg0 = deriveAddress(S, "m/44'/0'/0'/1/0", '', 'main');
  const rcv5 = deriveAddress(S, "m/44'/0'/0'/0/5", '', 'main');
  for (const a of [addr, chg0, rcv5]) assert.ok(mine.includes(a), 'eigene Adresse in der Liste');
  for (const a of [addr, chg0, rcv5]) {
    assert.match(a, /^1/, 'Mainnet-Format');
    assert.equal(checkAddress(a, 'btc'), true, 'formal gültige BTC-Altadresse (deshalb nötig)');
    assert.equal(refundProblem(a, 'btc', mine), 'own');
    assert.equal(refundProblem(a, 'bch', mine), 'own');
    assert.equal(refundProblem(' ' + a + ' ', 'usdt-erc20', mine), 'own');
  }
  const foreign = deriveAddress(createMnemonic(12), P, '', 'main');
  assert.equal(refundProblem(foreign, 'btc', mine), null, 'fremde BSV-Adresse: Format-Prüfung unverändert');
  assert.equal(refundProblem(foreign, 'usdt-erc20', mine), 'bsv', 'Punkt 11: „Das ist eine BSV-Adresse“');
  assert.equal(refundProblem('0x52908400098527886E0F7030069857D2E4169EE7', 'usdt-erc20', mine), null);
  assert.equal(refundProblem('', 'btc', mine), null);
  // WIF-Wallet: nur die eine Adresse
  assert.deepEqual(await ownAddressesLocal({ mnemonic: '', passphrase: '', path: 'wif', address: addr, net: 'main' }), [addr]);
  // Meldung erklärt warum (DE/EN)
  const de = sw('DE', 'swErrRefundMine', { c: 'BTC' }), en = sw('EN', 'swErrRefundMine', { c: 'BTC' });
  assert.match(de, /Adresse deiner Kallubi-Wallet \(BSV\), keine BTC-Adresse/); assert.match(de, /alte BTC- oder BCH-Adressen/); assert.match(de, /wäre verloren/);
  assert.match(en, /address of your Kallubi wallet \(BSV\), not a BTC address/); assert.match(en, /would be lost/);
  const scr = R('src/features/swap/SwapScreen.tsx');
  assert.match(scr, /refundProblem\(refund, coin, mine\) === 'own'\) \{[\s\S]*?swErrRefundMine/);
  assert.match(scr, /dest\.trim\(\) === own \|\| mine\.includes\(dest\.trim\(\)\)/);
});

test('B3: Hinweis-Höhe wird oben frei gehalten; Hinweis bleibt während eines neuen Versuchs stehen (kein Doppel-Sprung)', () => {
  // Ablauf eines 30-s-Versuchs ohne Netz: Fehler → Start (error=null, loading) → wieder Fehler
  let shown = false;
  shown = nextOfflineShown('Netz', false, shown); assert.equal(shown, true);
  shown = nextOfflineShown(null, true, shown); assert.equal(shown, true, 'beim Neuversuch NICHT kurz weg');
  shown = nextOfflineShown('Netz', false, shown); assert.equal(shown, true);
  shown = nextOfflineShown(null, true, shown); shown = nextOfflineShown(null, false, shown); assert.equal(shown, false, 'Erfolg → weg');
  assert.equal(nextOfflineShown(null, true, false), false, 'erstes Laden ohne Fehler: kein Hinweis');
  const lay = R('src/app/(tabs)/_layout.tsx');
  assert.match(lay, /<View style=\{\[styles\.main, \{ paddingTop: bannerH \}\]\}>/);
  assert.match(lay, /onLayout=\{\(e\) => \{ const h = Math\.round\(e\.nativeEvent\.layout\.height\)/);
  assert.ok(lay.indexOf('paddingTop: bannerH') < lay.indexOf('style={styles.overlay}'), 'Inhalt mit Polster, Hinweise darüber');
});

// Brücke wie KallubiKdfModule.kt: Bytes rein/raus
const bytesNative = (o: { hang?: () => boolean; seen?: Uint8Array[] } = {}): NativeKdf => ({
  async scrypt(pw, salt, log2n, r, p, dk) {
    assert.ok(pw instanceof Uint8Array && salt instanceof Uint8Array);
    if (o.hang?.()) return new Promise<Uint8Array>(() => {});
    o.seen?.push(pw);
    return new Uint8Array(nodeCrypto.scryptSync(Buffer.from(pw), Buffer.from(salt), dk, { N: 2 ** log2n, r, p, maxmem: 256 * 1024 * 1024 }));
  },
  async pbkdf2Sha256(pw, salt, c, dk) { return new Uint8Array(nodeCrypto.pbkdf2Sync(Buffer.from(pw), Buffer.from(salt), c, dk, 'sha256')); },
});
const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'; // öffentlicher Testvektor
const PW = 'test-passwort-b5-ä€';

test('B5: Passwort/Schlüssel als Bytes über die Brücke, Passwort-Puffer danach genullt; bit-gleich zu noble', async () => {
  const seen: Uint8Array[] = [];
  setNativeKdf(bytesNative({ seen }));
  const blob = await encryptSeedAsync(SEED, PW);
  assert.equal(nativeKdfState(), 'ok');
  assert.equal(decryptSeed(blob, PW), SEED, 'noble liest nativ verschlüsselte Datei (bit-gleiche Ableitung)');
  assert.ok(seen.length >= 1);
  for (const b of seen) assert.ok(b.every((x) => x === 0), 'Passwort-Bytes nach Gebrauch genullt');
  setNativeKdf(null);
  const kt = R('modules/kallubi-kdf/android/src/main/java/de/kallubi/kdf/KallubiKdfModule.kt');
  assert.match(kt, /AsyncFunction\("scrypt"\) Coroutine \{ pw: ByteArray, salt: ByteArray,/);
  assert.match(kt, /AsyncFunction\("pbkdf2Sha256"\) Coroutine \{ pw: ByteArray, salt: ByteArray,/);
  assert.doesNotMatch(kt, /fun hex\(|String\(c\)|pwHex/, 'kein Hex-Text mehr');
  assert.match(kt, /finally \{ Arrays\.fill\(pw, 0\) \}/);
});

test('B7: hängender nativer Aufruf → Zeitlimit, Rückfall auf noble (gleiches Ergebnis), nativ danach aus; Pause der Auto-Sperre höchstens 3 Min', async () => {
  let hang = false;
  setKdfTimeoutsForTest({ call: 80, selftest: 2000 });
  setNativeKdf(bytesNative({ hang: () => hang }));
  await encryptSeedAsync(SEED, PW); // Selbsttest + nativ ok
  assert.equal(nativeKdfState(), 'ok');
  hang = true;
  const p = encryptSeedAsync(SEED, PW);
  assert.equal(kdfRunning(), true, 'Pause aktiv');
  assert.equal(kdfRunning(Date.now() + KDF_PAUSE_MAX_MS + 1), false, 'nach 3 Min keine Pause mehr, auch wenn die Ableitung noch läuft');
  const blob = await p;
  assert.equal(decryptSeed(blob, PW), SEED, 'Rückfall noble, Ergebnis gleich');
  assert.equal(nativeKdfState(), 'off', 'nach Zeitlimit bleibt nativ aus');
  assert.equal(kdfRunning(), false);
  // Selbsttest hängt → aus
  setKdfTimeoutsForTest({ call: 80, selftest: 60 });
  setNativeKdf(bytesNative({ hang: () => true }));
  const b2 = await encryptSeedAsync(SEED, PW);
  assert.equal(nativeKdfState(), 'off'); assert.equal(decryptSeed(b2, PW), SEED);
  setNativeKdf(null); setKdfTimeoutsForTest(null);
  assert.equal(KDF_PAUSE_MAX_MS, 180_000);
});

test('B8/B10: Tresor-Text nennt die Geräte-Uhr; Mindestbetrag „mind. 0,00001 BSV (1.000 sats)“ (DE/EN)', () => {
  assert.match(r4('DE', 'vtHonest' as any), /die Uhrzeit des Geräts vorstellt/);
  assert.match(r4('EN', 'vtHonest' as any), /sets the device clock forward/);
  assert.equal(errText('DE', new Error('VAULT_AMOUNT')), 'Bitte einen gültigen Betrag eingeben: mind. 0,00001 BSV (1.000 sats).');
  assert.equal(errText('EN', new Error('VAULT_AMOUNT')), 'Please enter a valid amount: at least 0.00001 BSV (1,000 sats).');
});

test('C5 (Punkt 6): nach bestandenem Quiz Titel „Sicherung erledigt“, bei falscher Antwort bleibt „Sicherung fehlt noch“', () => {
  const S = createMnemonic(12); const w = S.split(' ');
  const pos = pickQuizPositions(w.length, 3);
  const right = Object.fromEntries(pos.map((i) => [i, w[i]]));
  const wrong = Object.fromEntries(pos.map((i, k) => [i, k === 0 ? w[i] + 'x' : w[i]]));
  let done = false;
  if (checkQuiz(S, wrong).length === 0) done = true;
  assert.equal(r4('DE', backupHeaderKeys(done).title), 'Sicherung fehlt noch');
  if (checkQuiz(S, right).length === 0) done = true;
  assert.equal(done, true);
  assert.equal(r4('DE', backupHeaderKeys(done).title), 'Sicherung erledigt');
  assert.equal(r4('EN', backupHeaderKeys(done).title), 'Backup done');
  assert.equal(backupHeaderKeys(done).sub, null);
  assert.match(R('src/app/backup.tsx'), /title=\{R\(backupHeaderKeys\(done\)\.title\)\}/);
});

test('B4: ehrliche Meldung bei 404 („Noch kein Update veröffentlicht“), eigene Update-Adresse statt r2.dev', async () => {
  const U = await import('../src/services/update');
  const C = await import('../src/config/update');
  assert.equal(U.updateErrorText(true, new U.UpdateError('UPDATE_NONE')), 'Noch kein Update veröffentlicht. Du hast die neueste Version.');
  assert.equal(U.updateErrorText(false, new U.UpdateError('UPDATE_NONE')), 'No update has been published yet. You have the latest version.');
  assert.match(U.updateErrorText(true, new U.UpdateError('UPDATE_NETWORK')), /Keine Verbindung/, 'echter Netzfehler bleibt ehrlich');
  assert.equal(C.UPDATE_HOST, 'updates.kallubi-bsv-explorer.de');
  assert.equal(C.UPDATE_MANIFEST_URL, 'https://updates.kallubi-bsv-explorer.de/update/android/latest.json');
  assert.equal(U.isAllowedApkUrl('https://updates.kallubi-bsv-explorer.de/update/android/abc/k.apk'), true);
  assert.equal(U.isAllowedApkUrl('https://pub-2f3cbd95d0764aa69cd4e371a75eed53.r2.dev/update/android/abc/k.apk'), false, 'alte Adresse nicht mehr erlaubt');
  const rt = R('src/features/update/updateRuntime.ts');
  assert.ok(rt.indexOf("if (r.status === 404) throw new UpdateError('UPDATE_NONE')") < rt.indexOf("if (!r.ok) throw new UpdateError('UPDATE_NETWORK')"));
  assert.match(R('scripts/publish-update.sh'), /BASE=\$\{KALLUBI_UPDATE_BASE:-https:\/\/updates\.kallubi-bsv-explorer\.de\}/);
});
