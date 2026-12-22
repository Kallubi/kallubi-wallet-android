import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, validateCreate, rateLimit, _resetRateLimit, COINS } from '../src/proxy.js';

const KEY = 'FAKE-TEST-KEY-0123456789abcdef';
const ENV = { CHANGENOW_API_KEY: KEY, ALLOWED_ORIGINS: 'https://kallubi-bsv-explorer.de', SWAP_ENABLED: '1' };
const BSV = '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA';
const BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const ID = 'abcdefghij1234';

function fakeFetch(handler) {
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init }); const r = await handler(url, init); return { status: r.status, json: async () => r.data }; };
  f.calls = calls;
  return f;
}
const req = (path, init) => new Request('https://proxy.test' + path, init);
const body = async (r) => JSON.parse(await r.text());
const reset = () => _resetRateLimit();

test('Pair-Validierung: eine Seite muss BSV sein', () => {
  assert.equal(validateCreate({ from: 'btc', to: 'eth', amount: '1', address: BTC }).error, 'bad_pair');
  assert.equal(validateCreate({ from: 'btc', to: 'bsv', amount: '0.001', address: BSV }).value.address, BSV);
  assert.equal(validateCreate({ from: 'btc', to: 'bsv', amount: '0.001', address: BTC }).error, 'bad_address');
  assert.equal(validateCreate({ from: 'bsv', to: 'btc', amount: '1', address: BTC }).error, 'refund_required');
  assert.equal(validateCreate({ from: 'btc', to: 'bsv', amount: '-1', address: BSV }).error, 'bad_amount');
  assert.equal(validateCreate({ from: 'btc', to: 'bsv', amount: '0.123456789', address: BSV }).error, 'bad_amount');
  assert.equal(validateCreate({ from: '__proto__', to: 'bsv', amount: '1', address: BSV }).error, 'bad_pair');
  assert.equal(validateCreate(null).error, 'bad_json');
});

test('min-amount: aktives Paar BTC→BSV', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: { minAmount: 0.0000187 } }));
  const r = await handle(req('/v1/min-amount?from=btc&to=bsv'), ENV, f);
  const j = await body(r);
  assert.equal(r.status, 200);
  assert.deepEqual([j.active, j.minAmount], [true, 0.0000187]);
  assert.equal(f.calls.length, 1);
  const u = new URL(f.calls[0].url);
  assert.equal(u.origin + u.pathname, 'https://api.changenow.io/v2/exchange/min-amount');
  assert.equal(f.calls[0].init.headers['x-changenow-api-key'], KEY); // Schluessel geht NUR an ChangeNOW
});

test('inaktives Paar BSV→BTC (pair_is_inactive) → active:false, kein Fehler', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 400, data: { error: 'pair_is_inactive', message: 'Pair is inactive' } }));
  const j = await body(await handle(req('/v1/min-amount?from=bsv&to=btc'), ENV, f));
  assert.deepEqual([j.ok, j.active], [true, false]);
  const e = await body(await handle(req('/v1/estimate?from=bsv&to=btc&amount=1'), ENV, f));
  assert.equal(e.active, false);
});

test('estimate liefert Betrag + belowMin', async () => {
  reset();
  const f = fakeFetch((url) => url.includes('min-amount') ? { status: 200, data: { minAmount: 0.0000187 } } : { status: 200, data: { fromAmount: 0.001, toAmount: 12.5, transactionSpeedForecast: '10-60', warningMessage: null } });
  const j = await body(await handle(req('/v1/estimate?from=btc&to=bsv&amount=0.001'), ENV, f));
  assert.deepEqual([j.active, j.belowMin, j.toAmount], [true, false, 12.5]);
  const j2 = await body(await handle(req('/v1/estimate?from=btc&to=bsv&amount=0.00001'), ENV, f));
  assert.equal(j2.belowMin, true);
});

test('Austausch anlegen: Auszahlungsadresse muss exakt unsere sein, sonst 502', async () => {
  reset();
  const good = fakeFetch(() => ({ status: 200, data: { id: ID, fromAmount: 0.001, toAmount: 10, payinAddress: BTC, payoutAddress: BSV } }));
  const mk = () => req('/v1/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'btc', to: 'bsv', amount: '0.001', address: BSV }) });
  const j = await body(await handle(mk(), ENV, good));
  assert.equal(j.ok, true);
  assert.equal(j.payoutAddress, BSV);
  const sent = JSON.parse(good.calls[0].init.body);
  assert.equal(sent.address, BSV);
  assert.equal(sent.flow, 'standard');
  const evil = fakeFetch(() => ({ status: 200, data: { id: ID, payinAddress: BTC, payoutAddress: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' } }));
  const r = await handle(mk(), ENV, evil);
  assert.equal(r.status, 502);
  assert.equal((await body(r)).error, 'payout_mismatch');
});

test('Austausch: nur JSON, Groessenlimit, ungueltiges JSON, falsche Methode', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: {} }));
  assert.equal((await handle(req('/v1/exchange', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' }), ENV, f)).status, 415);
  assert.equal((await handle(req('/v1/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x'.repeat(2000) }), ENV, f)).status, 413);
  assert.equal((await handle(req('/v1/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' }), ENV, f)).status, 400);
  assert.equal((await handle(req('/v1/exchange'), ENV, f)).status, 405);
  assert.equal(f.calls.length, 0, 'bei Fehlern kein Upstream-Aufruf');
});

test('Status: ID-Pruefung, Weitergabe nur fester Pfad', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: { id: ID, status: 'waiting', payinAddress: BTC, payoutAddress: BSV, secretFieldNotForwarded: KEY } }));
  assert.equal((await handle(req('/v1/exchange/status?id=../../x'), ENV, f)).status, 400);
  const r = await handle(req('/v1/exchange/status?id=' + ID), ENV, f);
  const txt = await r.text();
  assert.equal(r.status, 200);
  assert.ok(!txt.includes(KEY), 'Antwort enthaelt den Schluessel nie');
  assert.equal(new URL(f.calls[0].url).pathname, '/v2/exchange/by-id');
});

test('Nur fuenf feste Routen: alles andere 404 – kein Durchreichen beliebiger Pfade', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: {} }));
  for (const p of ['/', '/v2/exchange/currencies', '/v1/../v2/user', '/v1/wallet', '/v1/exchange/by-id', '/admin', '/v1/refund']) {
    assert.equal((await handle(req(p), ENV, f)).status, 404, p);
  }
  assert.equal(f.calls.length, 0);
});

test('Antworten enthalten den Schluessel nie (auch bei Upstream-Fehlern)', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 401, data: { error: 'unauthorized', message: 'bad key ' + KEY } }));
  for (const p of ['/v1/currencies', '/v1/min-amount?from=btc&to=bsv', '/v1/estimate?from=btc&to=bsv&amount=1', '/v1/exchange/status?id=' + ID]) {
    const r = await handle(req(p), ENV, f);
    assert.equal(r.status, 502, p);
    const t = await r.text();
    assert.ok(!t.includes(KEY));
  }
  const f4 = fakeFetch(() => ({ status: 400, data: { error: 'bad', message: 'echo ' + KEY.slice(0, 5) } }));
  const t = await (await handle(req('/v1/min-amount?from=btc&to=bsv'), ENV, f4)).text();
  assert.ok(!t.includes(KEY));
});

test('currencies: buy/sell-Flags aus ChangeNOW', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: [{ ticker: 'bsv', network: 'bsv', buy: true, sell: false }, { ticker: 'btc', network: 'btc', buy: true, sell: true }] }));
  const j = await body(await handle(req('/v1/currencies'), ENV, f));
  const bsv = j.coins.find((c) => c.id === 'bsv');
  assert.deepEqual([bsv.buy, bsv.sell, bsv.listed], [true, false, true]);
  assert.equal(j.coins.find((c) => c.id === 'doge').listed, false);
  assert.equal(j.coins.length, Object.keys(COINS).length);
});

test('CORS: erlaubte Origin bekommt Header, fremde Origin 403, OPTIONS 204, native (ohne Origin) ok', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: { minAmount: 1 } }));
  const ok = await handle(req('/v1/min-amount?from=btc&to=bsv', { headers: { Origin: 'https://kallubi-bsv-explorer.de' } }), ENV, f);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://kallubi-bsv-explorer.de');
  const bad = await handle(req('/v1/min-amount?from=btc&to=bsv', { headers: { Origin: 'https://evil.example' } }), ENV, f);
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('Access-Control-Allow-Origin'), null);
  const pre = await handle(req('/v1/exchange', { method: 'OPTIONS', headers: { Origin: 'https://kallubi-bsv-explorer.de' } }), ENV, f);
  assert.equal(pre.status, 204);
  assert.equal((await handle(req('/v1/min-amount?from=btc&to=bsv'), ENV, f)).status, 200);
});

test('Ratelimit: nach Limit 429 mit Retry-After; /exchange strenger', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: { minAmount: 1 } }));
  const env = { ...ENV, RATE_PER_MIN: '3' };
  const hdr = { headers: { 'CF-Connecting-IP': '203.0.113.9' } };
  for (let i = 0; i < 3; i++) assert.equal((await handle(req('/v1/min-amount?from=btc&to=bsv', hdr), env, f)).status, 200);
  const r = await handle(req('/v1/min-amount?from=btc&to=bsv', hdr), env, f);
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('Retry-After')) > 0);
  // anderer Besucher unberuehrt
  assert.equal((await handle(req('/v1/min-amount?from=btc&to=bsv', { headers: { 'CF-Connecting-IP': '203.0.113.10' } }), env, f)).status, 200);
  assert.equal(rateLimit('x', 1, 1000, 0).ok, true);
  assert.equal(rateLimit('x', 1, 1000, 10).ok, false);
  assert.equal(rateLimit('x', 1, 1000, 2000).ok, true);
});

test('Notausschalter + fehlendes Secret', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: {} }));
  assert.equal((await handle(req('/v1/currencies'), { ...ENV, SWAP_ENABLED: '0' }, f)).status, 503);
  const nokey = await handle(req('/v1/currencies'), { ...ENV, CHANGENOW_API_KEY: undefined }, f);
  assert.equal((await body(nokey)).error, 'swap_not_configured');
  assert.equal((await body(await handle(req('/v1/health'), { ...ENV, CHANGENOW_API_KEY: undefined }, f))).configured, false);
  assert.equal(f.calls.length, 0);
});

test('Proxy kann kein Geld bewegen: Quelltext enthaelt keine Signier-/Schluessel-/Broadcast-Logik', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/proxy.js', import.meta.url), 'utf8');
  for (const bad of ['PrivateKey', 'signature', 'broadcast', 'mnemonic', 'seed', 'console.log', 'console.error']) assert.ok(!src.includes(bad), bad);
  // genau zwei Upstream-Hosts: ChangeNOW (Kauf), Exolix (Verkauf)
  const hosts = [...new Set((src.match(/https?:\/\/[a-z0-9.-]+/g) || []))];
  assert.deepEqual(hosts.filter((h) => !/(changenow\.io|exolix\.com)$/.test(h) && !/\.test$/.test(h)).sort(), []);
});

const XENV = { ...ENV, EXOLIX_ENABLED: '1', EXOLIX_API_KEY: 'FAKE-EXOLIX-KEY-xyz' };
const XID = 'a1b2c3d4e5f6';

test('Exolix: capabilities – Verkauf nur aktiv mit Flag UND Secret', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: {} }));
  const caps = async (env) => body(await handle(req('/v1/capabilities'), env, f));
  assert.equal((await caps(ENV)).sell.enabled, false);
  assert.equal((await caps({ ...ENV, EXOLIX_ENABLED: '1' })).sell.enabled, false, 'Flag ohne Secret = aus');
  assert.equal((await caps({ ...ENV, EXOLIX_API_KEY: 'k' })).sell.enabled, false, 'Secret ohne Flag = aus');
  const on = await caps(XENV);
  assert.equal(on.sell.enabled, true);
  assert.equal(on.buy.provider, 'changenow');
  assert.equal(on.sell.provider, 'exolix');
  assert.equal(f.calls.length, 0);
});

test('Exolix aus (Standard): Verkauf-Rate = inaktiv, Anlegen/Status = 503, kein Upstream-Aufruf', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: {} }));
  const j = await body(await handle(req('/v1/estimate?from=bsv&to=btc&amount=5'), ENV, f));
  assert.deepEqual([j.active, j.reason], [false, 'sell_disabled']);
  const mk = () => req('/v1/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'bsv', to: 'btc', amount: '5', address: BTC, refundAddress: BSV }) });
  assert.equal((await handle(mk(), ENV, f)).status, 503);
  assert.equal((await handle(req('/v1/exchange/status?provider=exolix&id=' + XID), ENV, f)).status, 503);
  assert.equal(f.calls.length, 0);
});

test('Exolix Rate: Pfad, Parameter, Antwort normalisiert; Schluessel nur im Authorization-Header', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: { fromAmount: 5, toAmount: 0.00103732, rate: 0.0002, message: null, minAmount: 3.0676767, maxAmount: 48014.28 } }));
  const j = await body(await handle(req('/v1/estimate?from=bsv&to=btc&amount=5'), { ...XENV }, f));
  assert.deepEqual([j.active, j.provider, j.minAmount, j.belowMin, j.toAmount], [true, 'exolix', 3.0676767, false, 0.00103732]);
  const u = new URL(f.calls[0].url);
  assert.equal(u.origin + u.pathname, 'https://exolix.com/api/v2/rate');
  assert.equal(u.searchParams.get('coinFrom'), 'BSV');
  assert.equal(u.searchParams.get('coinTo'), 'BTC');
  assert.equal(u.searchParams.get('rateType'), 'float');
  assert.equal(f.calls[0].init.headers.Authorization, 'FAKE-EXOLIX-KEY-xyz');
  assert.ok(!f.calls[0].url.includes('FAKE-EXOLIX'));
  const low = await body(await handle(req('/v1/estimate?from=bsv&to=btc&amount=1'), XENV, f));
  assert.equal(low.belowMin, true);
  assert.equal(low.toAmount, null);
  const usdt = await body(await handle(req('/v1/estimate?from=bsv&to=usdt-trc20&amount=5'), XENV, f));
  const u2 = new URL(f.calls[f.calls.length - 1].url);
  assert.deepEqual([u2.searchParams.get('coinTo'), u2.searchParams.get('networkTo')], ['USDT', 'TRX']);
  assert.equal(usdt.provider, 'exolix');
});

test('Exolix Anlegen: Auszahlungsadresse muss stimmen, Rueckerstattung = eigene BSV-Adresse', async () => {
  reset();
  const mk = () => req('/v1/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'bsv', to: 'btc', amount: '5', address: BTC, refundAddress: BSV }) });
  const good = fakeFetch(() => ({ status: 200, data: { id: XID, amount: 5, amountTo: 0.001, depositAddress: BSV.replace('LqB', 'LqC'), withdrawalAddress: BTC, refundAddress: BSV } }));
  const j = await body(await handle(mk(), XENV, good));
  assert.equal(j.ok, true);
  assert.equal(j.provider, 'exolix');
  assert.equal(j.payoutAddress, BTC);
  const sent = JSON.parse(good.calls[0].init.body);
  assert.deepEqual([sent.coinFrom, sent.coinTo, sent.withdrawalAddress, sent.refundAddress, sent.rateType], ['BSV', 'BTC', BTC, BSV, 'float']);
  assert.equal(good.calls[0].init.headers.Authorization, 'FAKE-EXOLIX-KEY-xyz');
  const evil = fakeFetch(() => ({ status: 200, data: { id: XID, amount: 5, depositAddress: BSV, withdrawalAddress: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' } }));
  const r = await handle(mk(), XENV, evil);
  assert.equal(r.status, 502);
  assert.equal((await body(r)).error, 'payout_mismatch');
  // BSV -> BTC ohne Rueckerstattungsadresse wird schon vorher abgelehnt
  const noRefund = req('/v1/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'bsv', to: 'btc', amount: '5', address: BTC }) });
  assert.equal((await handle(noRefund, XENV, good)).status, 400);
});

test('Exolix Status: normalisiert, Schluessel nie in der Antwort', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: { id: XID, status: 'confirmation', amount: 5, amountTo: 0.001, depositAddress: BSV, withdrawalAddress: BTC, hashIn: { hash: 'ab'.repeat(32) }, leak: 'FAKE-EXOLIX-KEY-xyz' } }));
  const r = await handle(req('/v1/exchange/status?provider=exolix&id=' + XID), XENV, f);
  const txt = await r.text();
  const j = JSON.parse(txt);
  assert.equal(j.status, 'confirming');
  assert.ok(!txt.includes('FAKE-EXOLIX'));
  assert.equal(new URL(f.calls[0].url).pathname, '/api/v2/transactions/' + XID);
  assert.equal((await handle(req('/v1/exchange/status?provider=exolix&id=../x'), XENV, f)).status, 400);
  assert.equal((await handle(req('/v1/exchange/status?provider=evil&id=' + ID), XENV, f)).status, 400);
});

test('Kauf funktioniert weiter ohne Exolix-Secret (ChangeNOW allein)', async () => {
  reset();
  const f = fakeFetch(() => ({ status: 200, data: { minAmount: 0.0000187 } }));
  const j = await body(await handle(req('/v1/min-amount?from=btc&to=bsv'), { ...ENV, EXOLIX_ENABLED: '0' }, f));
  assert.deepEqual([j.active, j.provider], [true, 'changenow']);
});

/* ---------- UI-Fix 2.12.2026: gemeinsame Coin-Liste ---------- */
import fsx from 'node:fs';
import { COIN_DATA, COIN_FP } from '../src/coins.js';
test('UI-Fix: Proxy nutzt die gemeinsame Coin-Liste (42 + BSV), Adressen je Netz, Verkauf nur Exolix-Coins', async () => {
  const P = await import('../src/proxy.js');
  assert.equal(COIN_FP, '917f8394f318b2ec');
  assert.equal(Object.keys(P.COINS).length, 43);
  const VEC = JSON.parse(fsx.readFileSync(new URL('./vectors/swap-addr-2026-12-02.json', import.meta.url), 'utf8'));
  const CN = JSON.parse(fsx.readFileSync(new URL('./vectors/changenow-subset-2026-12-02.json', import.meta.url), 'utf8'));
  for (const c of COIN_DATA.coins) {
    for (const a of VEC.good[c.re]) assert.equal(P.checkAddress(a, c.id), true, c.id + ' ' + a);
    for (const a of VEC.bad[c.re] || []) assert.equal(P.checkAddress(a, c.id), false, c.id + ' ' + a);
    const r = CN.rows.find((x) => x.ticker === c.ticker && x.network === c.network);
    assert.ok(r && r.buy === true, c.id);
    assert.equal(P.checkPair(c.id, 'bsv'), null, c.id);
    assert.equal(P.checkPair('bsv', c.id), c.xc ? null : 'bad_pair', c.id);
    assert.equal(P.COINS[c.id].ticker, c.ticker); assert.equal(P.COINS[c.id].network, c.network);
  }
  assert.equal(P.checkPair('usdc-sol', 'usdt-trc20'), 'bad_pair');
  assert.equal(P.checkPair('__proto__', 'bsv'), 'bad_pair');
});
