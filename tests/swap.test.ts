/** r2: Tauschen – Prüfregeln (Port aus Desktop r4 wallet-swap.cjs) und Schutz bei der BSV-Einzahlung. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  bsvToSats, buildCreate, checkAddress, checkAmount, checkCreated, createSwapClient, DEMO_PAYIN_BSV, depositFromStatus, checkStatusFor, ESTIMATE_MAX_AGE_MS, isFinal, satsToBsvStr, SWAP_BASE, normalizeProxyUrl, resolveSwapBase, providerFor,
} from '../src/services/swap';

const OWN = '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA';
const PAYIN = '189MEqJABnQTih5L5vdk2pKGmvALBdvgp6';
const BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

test('Swap: Proxy-URL nur https, kein Schlüssel im Code', () => {
  assert.equal(SWAP_BASE, '');
  assert.equal(normalizeProxyUrl('https://kallubi-swap-proxy.example.workers.dev/v1/'), 'https://kallubi-swap-proxy.example.workers.dev/v1');
  for (const bad of ['http://x.dev/v1', 'https://u:p@x.dev', 'https://x.dev/v1?k=1', 'javascript:alert(1)', 'https://x.dev/#a', '', null, 'https://']) assert.equal(normalizeProxyUrl(bad as any), '');
  // r10b: kein Override mehr – immer die eingebaute Basis, auch bei gleichem Host
  assert.equal(resolveSwapBase('https://a.dev/v2', 'https://a.dev/v1'), 'https://a.dev/v1');
  assert.equal(resolveSwapBase('https://evil.dev/v1', 'https://a.dev/v1'), 'https://a.dev/v1');
  assert.equal(resolveSwapBase('https://a.dev.evil.dev/v1', 'https://a.dev/v1'), 'https://a.dev/v1');
  assert.equal(resolveSwapBase('https://a.dev/v1', ''), '');
  assert.equal(resolveSwapBase('nope'), SWAP_BASE);
  assert.deepEqual([providerFor('btc'), providerFor('bsv')], ['changenow', 'exolix']);
  const src = fs.readFileSync(__dirname + '/../src/services/swap.ts', 'utf8');
  assert.doesNotMatch(src, /x-changenow-api-key|api_key|apiKey\s*[:=]\s*['"]/i);
});

test('Swap: Beträge und Adressen', () => {
  assert.equal(bsvToSats('0.00012345'), 12345);
  assert.equal(satsToBsvStr(12345), '0.00012345');
  assert.throws(() => bsvToSats('0'));
  assert.throws(() => checkAmount('1.123456789', 'bsv'));
  assert.equal(checkAmount('1,5', 'btc'), '1.5');
  assert.ok(checkAddress(BTC, 'btc'));
  assert.ok(!checkAddress(OWN, 'eth'));
});

test('Swap: buildCreate setzt eigene Adresse fest', () => {
  const out = buildCreate({ from: 'bsv', to: 'btc', amount: '0.5', address: BTC }, OWN, 'main');
  assert.deepEqual(out, { from: 'bsv', to: 'btc', amount: '0.5', address: BTC, refundAddress: OWN });
  const inn = buildCreate({ from: 'btc', to: 'bsv', amount: '0.01', address: 'IGNORIERT', refundAddress: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }, OWN, 'main'); // RC1: Rückerstattung Pflicht
  assert.equal(inn.address, OWN);
  assert.throws(() => buildCreate({ from: 'bsv', to: 'btc', amount: '1', address: OWN }, OWN, 'main'));
  assert.throws(() => buildCreate({ from: 'btc', to: 'eth', amount: '1', address: BTC }, OWN, 'main'));
  assert.throws(() => buildCreate({ from: 'bsv', to: 'btc', amount: '1', address: BTC }, OWN, 'test'));
});

test('Swap: checkCreated erkennt falsche Antworten', () => {
  const req = buildCreate({ from: 'bsv', to: 'btc', amount: '0.5', address: BTC }, OWN, 'main');
  assert.equal(checkCreated({ id: 'abc123def45678', payinAddress: PAYIN, payoutAddress: BTC }, req), true);
  assert.throws(() => checkCreated({ id: 'abc123def45678', payinAddress: PAYIN, payoutAddress: 'bc1qandere' }, req));
  assert.throws(() => checkCreated({ id: 'abc123def45678', payinAddress: 'kein-bsv', payoutAddress: BTC }, req));
});

test('Swap: Einzahlung nur aus echtem, passendem Status', () => {
  const st = { id: 'abc123def45678', status: 'waiting', fromCurrency: 'bsv', refundAddress: OWN, payinAddress: PAYIN, expectedAmountFrom: '0.5' };
  assert.deepEqual(depositFromStatus(st, OWN, { payinAddress: PAYIN, sats: 50_000_000 }), { address: PAYIN, satoshis: 50_000_000 });
  assert.throws(() => depositFromStatus({ ...st, demo: true }, OWN), /DEMO/);
  assert.throws(() => depositFromStatus({ ...st, payinAddress: DEMO_PAYIN_BSV }, OWN), /DEMO/);
  assert.throws(() => depositFromStatus({ ...st, payinAddress: OWN, refundAddress: OWN }, OWN), /eigene/);
  assert.throws(() => depositFromStatus({ ...st, status: 'finished' }, OWN));
  assert.throws(() => depositFromStatus({ ...st, refundAddress: PAYIN }, OWN));
  assert.throws(() => depositFromStatus(st, OWN, { payinAddress: OWN }), /geändert/);
  assert.throws(() => depositFromStatus(st, OWN, { sats: 1 }), /geändert/);
  assert.ok(isFinal('finished') && isFinal('refunded') && !isFinal('waiting'));
});

test('Swap: Client – Header, keine Weiterleitung, Fehler-Code, Query-Kodierung', async () => {
  const calls: { url: string; init: any }[] = [];
  const fake = async (url: string, init: any) => {
    calls.push({ url, init });
    if (url.includes('/capabilities')) return { ok: false, status: 503, json: async () => ({ ok: false, error: 'swap_not_configured' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, toAmount: '0.1' }) };
  };
  const c = createSwapClient(fake, 'https://example.invalid/api/swap');
  await assert.rejects(c.config(), (e: any) => e.code === 'swap_not_configured');
  await assert.rejects(createSwapClient(fake, '').config(), (e: any) => e.code === 'swap_not_configured');
  const q = await c.quote('btc', 'bsv', '1.5');
  assert.equal(q.toAmount, '0.1');
  assert.equal(calls[1].url, 'https://example.invalid/api/swap/estimate?from=btc&to=bsv&amount=1.5');
  const st = await c.status('abc123def45678', 'exolix');
  assert.equal(calls[2].url, 'https://example.invalid/api/swap/exchange/status?id=abc123def45678&provider=exolix');
  assert.equal(calls[1].init.redirect, 'error');
  assert.equal(calls[1].init.headers['X-Kallubi-Client'], 'wallet');
  await assert.rejects(c.status('../../etc'), /Swap-ID/);
  assert.equal(calls.length, 3);
});

const DESK = ['/workspace/kallubi-desktop-r6/wallet-swap.cjs', '/workspace/wallet-redesign/r4/wallet-swap.cjs', process.env.KALLUBI_DESKTOP ? process.env.KALLUBI_DESKTOP.replace(/\/$/, '') + '/wallet-swap.cjs' : ''].filter(Boolean).find((p) => fs.existsSync(p)) || '';
test('Swap: gleiche Ergebnisse wie Desktop r4', { skip: !fs.existsSync(DESK) && 'Desktop-Code nicht vorhanden' }, () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const D = require(DESK);
  for (const v of ['1', '0.00000001', '123.45678901', '21000000']) assert.equal(bsvToSats(v), D.bsvToSats(v));
  for (const [a, c] of [[BTC, 'btc'], [OWN, 'bsv'], ['0x' + 'a'.repeat(40), 'eth'], [OWN, 'eth']] as const) assert.equal(checkAddress(a, c), D.checkAddress(a, c));
  const p = { from: 'bsv', to: 'btc', amount: '0.5', address: BTC };
  assert.deepEqual(buildCreate(p, OWN, 'main'), D.buildCreate(p, OWN, 'main'));
});

test('Swap Kauf (X → BSV): Auszahlung = eigene Empfangsadresse, Quell-Coin-Einzahlungsadresse wird geprüft', () => {
  // RC1: Rückerstattung ist Pflicht – leer wird abgelehnt
  assert.throws(() => buildCreate({ from: 'btc', to: 'bsv', amount: '0.001', address: 'ATTACKER', refundAddress: '' }, OWN, 'main'), /Rückerstattungsadresse fehlt/);
  const req = buildCreate({ from: 'btc', to: 'bsv', amount: '0.001', address: 'ATTACKER', refundAddress: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }, OWN, 'main');
  assert.equal(req.address, OWN); // Eingabefeld „address“ wird bei Kauf ignoriert – immer die eigene Adresse
  assert.equal(req.refundAddress, 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq');
  assert.equal(checkCreated({ id: 'abc123def45678', payinAddress: BTC, payoutAddress: OWN }, req), true);
  assert.throws(() => checkCreated({ id: 'abc123def45678', payinAddress: 'kein-btc', payoutAddress: OWN }, req), /Einzahlungsadresse/);
  assert.throws(() => checkCreated({ id: 'abc123def45678', payinAddress: BTC, payoutAddress: 'ANDERE' }, req), /Auszahlungsadresse/);
  assert.throws(() => buildCreate({ from: 'btc', to: 'bsv', amount: '0.001' }, OWN, 'test'), /Mainnet/);
  assert.throws(() => buildCreate({ from: 'btc', to: 'bsv', amount: '0' }, OWN, 'main'));
  assert.throws(() => buildCreate({ from: 'btc', to: 'bsv', amount: '1e-3' }, OWN, 'main'));
  assert.throws(() => buildCreate({ from: 'btc', to: 'bsv', amount: '0.001', refundAddress: 'bad' }, OWN, 'main'));
});

test('Swap Kauf-Build: Verkauf bleibt ohne SELL-Flag aus, Create-Pfad sperrt Verkauf/Testnet, kein Schlüssel in der App', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../src/features/swap/SwapScreen.tsx'), 'utf8');
  assert.match(src, /dir === 'out' && !sellOn/);
  assert.match(src, /network !== 'main'/);
  // 1.0.5: buy pays out to the current rotating receive address (payTo); sell keeps the main address (own)
  assert.match(src, /buildCreate\([^)]*payTo, network, mineNow\)/);
  assert.match(src, /const payTo = to === 'bsv' \? await payoutNow\(mineNow\) : own/);
  assert.match(src, /const own = session\?\.wallet\.address/);
  const feat = fs.readFileSync(path.resolve(__dirname, '../src/config/features.ts'), 'utf8');
  assert.match(feat, /SELL: process\.env\.EXPO_PUBLIC_KALLUBI_SWAP === '1' && process\.env\.EXPO_PUBLIC_KALLUBI_SELL === '1'/);
  for (const f of ['src/services/swap.ts', 'src/features/swap/SwapScreen.tsx']) {
    assert.doesNotMatch(fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8'), /CHANGENOW_API_KEY|x-api-key|api[_-]?key\s*[:=]/i);
  }
});

test('Swap r5: Status-Antwort muss zu genau diesem Tausch und dieser Wallet gehören', () => {
  const st = { id: 'ABCDEFGHIJKLMN', status: 'waiting', fromCurrency: 'btc', toCurrency: 'bsv', payoutAddress: OWN } as any;
  assert.equal(checkStatusFor(st, 'ABCDEFGHIJKLMN', OWN), st);
  assert.throws(() => checkStatusFor(st, 'ZZZZZZZZZZZZZZ', OWN), /ungültige Antwort/);
  assert.throws(() => checkStatusFor(null, 'ABCDEFGHIJKLMN', OWN), /ungültige Antwort/);
  assert.throws(() => checkStatusFor({ ...st, id: undefined }, 'ABCDEFGHIJKLMN', OWN), /ungültige Antwort/);
  assert.throws(() => checkStatusFor({ ...st, payoutAddress: PAYIN }, 'ABCDEFGHIJKLMN', OWN), /nicht zu dieser Wallet/);
  assert.equal(checkStatusFor({ ...st, payoutAddress: undefined }, 'ABCDEFGHIJKLMN', OWN).status, 'waiting');
  assert.equal(ESTIMATE_MAX_AGE_MS, 600000);
});

test('Swap r5: Kauf-Build – Verkauf nie ohne Flag, Bildschirm prüft Schätzung-Alter, Doppeltipp-Sperre, Status-Prüfung', () => {
  const src = fs.readFileSync(__dirname + '/../src/features/swap/SwapScreen.tsx', 'utf8');
  assert.match(src, /creatingRef\.current/);
  assert.match(src, /ESTIMATE_MAX_AGE_MS/);
  assert.match(src, /checkStatusFor\(await client\.status/);
  assert.match(src, /if \(!sellOn\) throw new Error\('Swap: sell_disabled'\)/);
  assert.match(src, /dir === 'out' && !sellOn/);
  const feat = fs.readFileSync(__dirname + '/../src/config/features.ts', 'utf8');
  assert.match(feat, /SELL: process\.env\.EXPO_PUBLIC_KALLUBI_SWAP === '1' && process\.env\.EXPO_PUBLIC_KALLUBI_SELL === '1'/);
});
