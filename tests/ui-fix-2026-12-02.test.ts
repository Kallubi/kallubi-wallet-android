/**
 * UI-Fix 2.12.2026 (Version bleibt 1.0.4): Intro/Logo, ganze Tastenfläche, sichere Ränder (Insets) überall,
 * Tablet-Spalte, Coin-Auswahl (gegen ChangeNOW geprüft), Adress-Prüfung je Netz, „Eigene Gebühr“ inkl. Offline senden.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { buildCreate, checkAddress, coinMatches, COINS, needsMemo } from '../src/services/swap';
import { SWAP_COIN_DATA, SWAP_COIN_FP } from '../src/services/swapCoins';
import { feeForSize, normalizeRate, parseCustomRate } from '../src/services/fee';
import { MAX_FEE_RATE, MAX_FEE_SATS, MIN_FEE_RATE, MIN_FEE_SATS } from '../src/config/wallet';
import { OFFLINE_STRINGS } from '../src/features/offline/strings';
import { sw, type SwKey } from '../src/i18n/swap';

const root = path.join(__dirname, '..');
const R = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const VEC = JSON.parse(R('tests/vectors/swap-addr-2026-12-02.json'));
const CN = JSON.parse(R('tests/vectors/changenow-subset-2026-12-02.json'));
const coins = SWAP_COIN_DATA.coins;

test('Coins: 42 Stück, Fingerabdruck, alle gängigen inkl. USDC/USDT auf mehreren Netzen', () => {
  assert.equal(SWAP_COIN_FP, '917f8394f318b2ec');
  assert.equal(coins.length, 42);
  const ids = coins.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of ['btc', 'eth', 'ltc', 'sol', 'doge', 'xrp', 'bnb', 'trx', 'ada', 'usdt-erc20', 'usdt-trc20', 'usdt-bsc', 'usdt-sol', 'usdt-matic', 'usdc-erc20', 'usdc-sol', 'usdc-bsc', 'usdc-base', 'usdc-arbitrum']) assert.ok(ids.includes(m), m);
  assert.equal(Object.keys(COINS).length, 43); // + bsv
});

test('Coins = ChangeNOW-Liste (Stand 2.12.2026): aktiv, kaufbar, Memo-Pflicht passt', () => {
  for (const c of coins) {
    const r = CN.rows.find((x: { ticker: string; network: string }) => x.ticker === c.ticker && x.network === c.network);
    assert.ok(r && !r.missing, c.id);
    assert.equal(r.buy, true, c.id);
    assert.equal(!!r.isExtraIdSupported, !!c.memo, c.id);
    assert.equal(needsMemo(c.id), !!c.memo, c.id);
  }
  assert.equal(needsMemo('bsv'), false);
  assert.equal(needsMemo('__proto__'), false);
});

test('Adress-Prüfung je Coin/Netz (gut/schlecht) + typische Verwechslungen', () => {
  for (const c of coins) {
    assert.ok((VEC.good[c.re] || []).length > 0, c.re);
    for (const a of VEC.good[c.re]) assert.equal(checkAddress(a, c.id), true, c.id + ' ' + a);
    for (const a of VEC.bad[c.re] || []) assert.equal(checkAddress(a, c.id), false, c.id + ' ' + a);
  }
  assert.equal(checkAddress(VEC.good.tron[0], 'usdt-erc20'), false);
  assert.equal(checkAddress(VEC.good.evm[0], 'usdt-trc20'), false);
  assert.equal(checkAddress(VEC.good.evm[0], 'usdc-sol'), false);
});

test('Kauf mit neuer Coin: Rückerstattung muss zum Netz passen', () => {
  const own = '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA';
  const ok = buildCreate({ from: 'usdc-sol', to: 'bsv', amount: '25', refundAddress: VEC.good.sol[0] }, own, 'main');
  assert.equal(ok.address, own);
  assert.throws(() => buildCreate({ from: 'usdc-sol', to: 'bsv', amount: '25', refundAddress: VEC.good.evm[0] }, own, 'main'));
  assert.throws(() => buildCreate({ from: 'usdc-erc20', to: 'bsv', amount: '1.1234567', refundAddress: VEC.good.evm[0] }, own, 'main'));
});

test('Suche in der Coin-Auswahl (gleich wie Desktop)', () => {
  const hit = (q: string) => coins.filter((c) => coinMatches(c, q)).map((c) => c.id);
  assert.equal(hit('').length, 42);
  assert.deepEqual(hit('usdc').sort(), coins.filter((c) => c.id.startsWith('usdc-')).map((c) => c.id).sort());
  assert.ok(hit('tron').includes('usdt-trc20'));
  assert.ok(hit('TRC20').includes('usdt-trc20'));
  assert.ok(hit('solana').includes('usdc-sol') && hit('solana').includes('sol'));
  assert.deepEqual(hit('gibtsnicht'), []);
});

test('Parität: Coin-Daten byte-gleich in Android, Proxy und Desktop', () => {
  const body = (s: string) => { const i = s.indexOf('{\n "version"'); return JSON.parse(s.slice(i, s.indexOf('\n};', i) + 2)); };
  const d = body(R('src/services/swapCoins.ts'));
  assert.deepEqual(body(R('worker/src/coins.js')), d);
  const desk = process.env.KALLUBI_DESKTOP || path.join(root, '..', 'desktop');
  const f = path.join(desk, 'swap-coins.js');
  if (fs.existsSync(f)) assert.deepEqual(body(fs.readFileSync(f, 'utf8')), d);
});

test('Kaufen-Oberfläche: echte Auswahl mit Suche, Gruppen, Netz, Memo groß + Kopieren; Texte DE/EN', () => {
  const p = R('src/features/swap/CoinPicker.tsx'); const s = R('src/features/swap/SwapScreen.tsx');
  for (const id of ['-list', '-search', '-close']) assert.ok(p.includes("testID={testID + '" + id + "'}"), id);
  assert.match(p, /testID = 'swap-coin'/);
  assert.match(s, /<CoinPicker/);
  assert.doesNotMatch(s, /<Chip/);
  assert.match(s, /testID="swap-memo"/);
  assert.match(s, /testID="swap-refund-memo"/);
  for (const k of ['swPick', 'swSearch', 'swNoHit', 'swGrpTop', 'swGrpStable', 'swGrpMore', 'swNet', 'swMemoT', 'swMemoBody', 'swMemoCopy', 'swRefundMemoHint'] as SwKey[]) {
    const de = sw('DE', k), en = sw('EN', k);
    assert.ok(de && en && de !== k && en !== k, k);
  }
});

test('Gebühr: N6-Standard, eigene Gebühr 100–5000 sat/kB, Deckel 10.000 sats; für alle sichtbar', () => {
  assert.equal(MIN_FEE_RATE, 100); assert.equal(MAX_FEE_RATE, 5000); assert.equal(MAX_FEE_SATS, 10000); assert.equal(MIN_FEE_SATS, 50);
  for (const b of [100, 226, 374, 1000, 5000]) assert.equal(feeForSize(b, 'normal'), Math.max(50, Math.ceil(b * 110 / 1000)));
  assert.equal(parseCustomRate('110'), 110);
  assert.equal(parseCustomRate('5000'), 5000);
  for (const bad of ['', '99', '5001', '1.5', 'abc', '-100']) assert.throws(() => normalizeRate(parseCustomRate(bad)), bad);
  const send = R('src/app/(tabs)/send.tsx');
  for (const id of ['send-fee-adjust', 'fee-auto-on', 'fee-custom-on', 'fee-custom', 'fee-custom-hint']) assert.match(send, new RegExp('"' + id + '"'), id);
});

test('Offline senden: Auto/Eigene Gebühr (100–1000 sat/kB), 50-sat-Minimum und 10.000-sat-Deckel vor dem Signieren', () => {
  const o = R('src/features/offline/OfflineScreen.tsx');
  assert.match(o, /const OFFLINE_MAX_RATE = 1000;/);
  assert.match(o, /ctl\.prepare\(s\.id, to, sats, rate\)/);
  assert.match(o, /BigInt\(prep\.intent\.fee\) > BigInt\(MAX_FEE_SATS\)\) \{ await ctl\.cancel\(prep\.requestIdHex, true\)/);
  assert.match(o, /BigInt\(prep\.intent\.fee\) < BigInt\(MIN_FEE_SATS\)/);
  for (const id of ['offline-fee-auto', 'offline-fee-custom', 'offline-fee-input', 'offline-fee-hint']) assert.match(o, new RegExp('"' + id + '"'), id);
  for (const k of ['feeT', 'feeAuto', 'feeCustom', 'feeRate', 'feeAutoHint', 'feeCustomHint', 'feeBad'] as const) {
    const v = (OFFLINE_STRINGS as Record<string, readonly string[]>)[k]; assert.ok(v && v[0] && v[1], k);
  }
  // gleiche Texte wie Desktop
  const desk = process.env.KALLUBI_DESKTOP || path.join(root, '..', 'desktop');
  const f = path.join(desk, 'offline-strings.js');
  if (fs.existsSync(f)) {
    const w: { OFFLINE_STRINGS?: Record<string, string[]> } = {};
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('node:vm').runInNewContext(fs.readFileSync(f, 'utf8'), { window: w });
    for (const k of ['feeT', 'feeAuto', 'feeCustom', 'feeRate', 'feeAutoHint', 'feeCustomHint', 'feeBad']) assert.equal(JSON.stringify(w.OFFLINE_STRINGS![k]), JSON.stringify((OFFLINE_STRINGS as Record<string, readonly string[]>)[k]), k);
  }
});

test('Ganze Tastenfläche: Kinder von Tasten/Zeilen nehmen keine Berührung, Zeilen über die volle Breite', () => {
  const u = R('src/components/ui.tsx');
  assert.match(u, /<View pointerEvents="none" style=\{\[s\.btnInner/);
  assert.match(u, /hitSlop=/);
  const check = u.slice(u.indexOf('export function Check'), u.indexOf('export function Check') + 1500);
  assert.match(check, /pointerEvents="none"/);
  assert.match(u, /checkRow: \{[^}]*alignSelf: 'stretch'/);
  assert.match(u, /minHeight: 44/);
});

test('Sichere Ränder: jede Seite/jeder Dialog nutzt Insets (SafeScroll/Modal-Pad), keine nackte ScrollView als Seite', () => {
  for (const f of ['src/app/index.tsx', 'src/app/(tabs)/receive.tsx', 'src/app/(tabs)/history.tsx', 'src/app/(tabs)/more.tsx', 'src/components/Legal.tsx', 'src/features/offline/OfflineScreen.tsx']) {
    const s = R(f); assert.match(s, /SafeScroll/, f); assert.doesNotMatch(s, /<ScrollView[\s>]/, f);
  }
  const safe = R('src/components/safe.tsx');
  assert.match(safe, /useSafeAreaInsets\(\)/); assert.match(safe, /i\.left/); assert.match(safe, /i\.right/); assert.match(safe, /i\.top/); assert.match(safe, /i\.bottom/);
  assert.match(safe, /CONTENT_MAX = 720/);
  // Emulator-Fund: Edge-to-Edge → adjustResize wirkt nicht; Tastatur verdeckte Eingabefelder
  assert.match(safe, /keyboardDidShow/); assert.match(safe, /keyboardDidHide/);
  assert.match(safe, /<View ref=\{boxRef\}[^>]*kbOverlap > 0 && \{ paddingBottom: kbOverlap \}/);
  assert.match(safe, /paddingBottom: Math\.max\(i\.bottom, kb\) \+ 18/);
  // Emulator-Fund: beim Scrollen lief Text unter Uhr/Akku – Abdeckung in Höhe der Statusleiste, ohne Berührung
  assert.match(safe, /pointerEvents="none"[\s\S]{0,160}position: 'absolute', top: 0, left: 0, right: 0, height: p\.top, backgroundColor: colors\.bg/);
  for (const f of ['src/app/(tabs)/send.tsx', 'src/components/ReAuth.tsx', 'src/features/swap/SwapScreen.tsx', 'src/features/swap/CoinPicker.tsx']) {
    const s = R(f);
    const n = (s.match(/<Modal /g) || []).length;
    assert.ok(n > 0, f);
    assert.equal((s.match(/<Modal [^>]*statusBarTranslucent navigationBarTranslucent/g) || []).length, n, f);
    assert.match(s, /useModalPad\(\)/, f);
  }
  const tabs = R('src/app/(tabs)/_layout.tsx');
  assert.match(tabs, /TabInsetsContext\.Provider/); assert.match(tabs, /insets\.left/); assert.match(tabs, /insets\.right/);
});

test('Intro/Logo: Startbild = goldenes K im Android-Kreis, Intro ~1,8 s, ohne Bewegung bei „Animationen reduzieren“', () => {
  const png = PNG.sync.read(fs.readFileSync(path.join(root, 'assets/images/splash-icon.png')));
  assert.equal(png.width, 1024); assert.equal(png.height, 1024);
  // alles Sichtbare liegt im Kreis (Android 12+ maskiert auf r ≈ 1024/3)
  let maxR = 0, seen = 0;
  for (let y = 0; y < 1024; y += 2) for (let x = 0; x < 1024; x += 2) {
    if (png.data[(y * 1024 + x) * 4 + 3] > 16) { seen++; maxR = Math.max(maxR, Math.hypot(x - 511.5, y - 511.5)); }
  }
  assert.ok(seen > 1000, 'Logo ist sichtbar');
  assert.ok(maxR < 330, 'Logo im Kreis (r=' + Math.round(maxR) + ')');
  const i = R('src/components/Intro.tsx');
  assert.match(i, /INTRO_IN_MS = 550/); assert.match(i, /INTRO_HOLD_MS = 850/); assert.match(i, /INTRO_OUT_MS = 400/);
  assert.match(i, /isReduceMotionEnabled/); assert.match(i, /pointerEvents="none"/);
  assert.match(R('src/app/_layout.tsx'), /<IntroOverlay \/>/);
});
