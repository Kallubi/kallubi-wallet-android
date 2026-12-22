/** 1.0.5: eigene Kallubi-API zuerst (Mainnet), WhatsOnChain als automatischer Rückfall. Ohne Netz: fetch ist eine Attrappe. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchAddressUtxosRaw, fetchBalancesBulk, fetchHistoryIdsBulk, resetNodeBreaker, _bulkState } from '../src/services/chain';
import { getNetwork, setActiveNetwork } from '../src/services/network';

const NODE = 'https://node.kallubi-bsv-explorer.de/v1/bsv/main';
const WOC = 'https://api.whatsonchain.com/v1/bsv/';
const A = '1KFHE7w8BhaENAswwryaoccDb6qcT6DbYY';
const T1 = 'aa'.repeat(32);
const T2 = 'bb'.repeat(32);
const T3 = 'cc'.repeat(32);
const real = globalThis.fetch;
const netBefore = getNetwork();
// Aufräumen je Test (t.after): alle Testdateien laufen in EINEM Prozess, ein globales afterEach würde fremde Tests stören.
// diese Tests prüfen die Einzel-Routen (Bulk-Routen: r45/r43); Bulk-Zustand je Test setzen und danach zurück
const keepBulk = _bulkState.offUntil;
const restore = () => { globalThis.fetch = real; setActiveNetwork(netBefore); _bulkState.offUntil = keepBulk; };

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
function fake(handler: (url: string, init: RequestInit) => Response | Promise<Response>): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => { const url = String(u); calls.push(url); return handler(url, init ?? {}); }) as typeof fetch;
  return calls;
}
function wocBalances(url: string, init: RequestInit, conf = 700): Response {
  const body = JSON.parse(String(init.body ?? '{}'));
  if (url.endsWith('/addresses/confirmed/balance')) return json(body.addresses.map((a: string) => ({ address: a, confirmed: conf })));
  if (url.endsWith('/addresses/unconfirmed/balance')) return json(body.addresses.map((a: string) => ({ address: a, unconfirmed: 0 })));
  return json({ error: 'x' }, 404);
}

test('Mainnet-Saldo: zuerst die eigene API, WhatsOnChain wird nicht gefragt', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('main');
  const calls = fake((url) => url.startsWith(NODE) ? json({ confirmed: 1000, unconfirmed: -200, utxos: 2 }) : json({ error: 'x' }, 500));
  const m = await fetchBalancesBulk([A]);
  assert.equal(m.get(A), 800);
  assert.ok(calls[0]!.startsWith(NODE + '/address/' + A + '/balance'));
  assert.equal(calls.filter((u) => u.startsWith(WOC)).length, 0);
});

test('Rückfall: HTTP 500 der eigenen API → Saldo von WhatsOnChain', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('main');
  const calls = fake((url, init) => url.startsWith(NODE) ? json({ error: 'boom' }, 500) : wocBalances(url, init));
  const m = await fetchBalancesBulk([A]);
  assert.equal(m.get(A), 700);
  assert.ok(calls[0]!.startsWith(NODE));
  assert.ok(calls.some((u) => u.startsWith(WOC + 'main/addresses/confirmed/balance')));
});

test('Rückfall: Zeitüberschreitung der eigenen API → Saldo von WhatsOnChain', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('main');
  fake((url, init) => {
    if (url.startsWith(NODE)) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    return wocBalances(url, init);
  });
  const m = await fetchBalancesBulk([A]);
  assert.equal(m.get(A), 700);
});

test('Rückfall: Fehler-Objekt mit HTTP 200 (z. B. {"error":"query"}) wird nie als 0 gelesen', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('main');
  fake((url, init) => url.startsWith(NODE) ? json({ error: 'query' }) : wocBalances(url, init));
  const m = await fetchBalancesBulk([A]);
  assert.equal(m.get(A), 700);
});

test('UTXOs: native Antwort {unspent, truncated:false} wird auf tx_hash/tx_pos umgesetzt', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('main');
  const calls = fake((url) => url.startsWith(NODE)
    ? json({ unspent: [{ txid: T1, vout: 1, value: 5000, height: 0, spentInMempool: false }, { txid: T2, vout: 0, value: 900, height: 900000, spentInMempool: true }], truncated: false })
    : json({ error: 'x' }, 500));
  const u = await fetchAddressUtxosRaw(A);
  assert.equal(u.length, 2);
  assert.deepEqual([u[0]!.tx_hash, u[0]!.tx_pos, u[0]!.value, u[0]!.height], [T1, 1, 5000, 0]);
  assert.equal(u[1]!.isSpentInMempoolTx, true);
  assert.equal(calls.filter((x) => x.startsWith(WOC)).length, 0);
});

test('Rückfall: abgeschnittene UTXO-Liste (truncated) → vollständige Liste von WhatsOnChain', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('main');
  const calls = fake((url) => {
    if (url.startsWith(NODE)) return json({ unspent: [{ txid: T1, vout: 0, value: 1, height: 5 }], truncated: true });
    if (url.includes('/unspent/all')) return json({ result: [{ tx_hash: T3, tx_pos: 2, value: 4242, height: 7 }] });
    return json({ error: 'x' }, 404);
  });
  const u = await fetchAddressUtxosRaw(A);
  assert.equal(u.length, 1);
  assert.equal(u[0]!.tx_hash, T3);
  assert.equal(u[0]!.value, 4242);
  assert.ok(calls.some((x) => x.startsWith(WOC + 'main/address/' + A + '/unspent/all')));
});

test('Verlauf: unbestätigte zuerst (Höhe 0), Blättern mit before=<next>', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('main');
  const next = '500:' + T3 + ':0';
  const calls = fake((url) => {
    if (!url.startsWith(NODE)) return json({ error: 'x' }, 500);
    if (url.includes('before=')) return json({ unconfirmed: [], confirmed: [{ tx_hash: T3, height: 400 }] });
    return json({ unconfirmed: [{ tx_hash: T1, height: 0 }], confirmed: [{ tx_hash: T2, height: 600 }], next });
  });
  const h = await fetchHistoryIdsBulk([A]);
  assert.deepEqual(h.map((x) => x.txid), [T1, T2, T3]);
  assert.equal(h[0]!.height, 0);
  assert.ok(calls[1]!.includes('before=' + encodeURIComponent(next)));
});

test('Rückfall: sehr langer Verlauf (mehr als 10 Seiten) → WhatsOnChain statt stiller Lücke', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('main');
  let page = 0;
  const calls = fake((url) => {
    if (url.startsWith(NODE)) {
      page++;
      const id = page.toString(16).padStart(64, '0');
      return json({ unconfirmed: [], confirmed: [{ tx_hash: id, height: 1000 - page }], next: (1000 - page) + ':' + id + ':0' });
    }
    if (url.endsWith('/addresses/history/all')) return json([{ address: A, confirmed: { result: [{ tx_hash: T2, height: 9 }] }, unconfirmed: { result: [] } }]);
    return json({ error: 'x' }, 404);
  });
  const h = await fetchHistoryIdsBulk([A]);
  assert.deepEqual(h.map((x) => x.txid), [T2]);
  assert.equal(page, 10);
  assert.ok(calls.some((u) => u.startsWith(WOC + 'main/addresses/history/all')));
});

test('Testnet bleibt unverändert: nur WhatsOnChain-Testnet, die eigene API wird nie gefragt', async (t) => {
  t.after(restore);
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: jeder Test startet mit geschlossenem Schalter
  _bulkState.offUntil = Number.MAX_SAFE_INTEGER;
  setActiveNetwork('test');
  const TA = 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn';
  const calls = fake((url, init) => wocBalances(url, init, 5));
  const m = await fetchBalancesBulk([TA]);
  assert.equal(m.get(TA), 5);
  assert.equal(calls.filter((u) => u.startsWith(NODE)).length, 0);
  assert.ok(calls.every((u) => u.startsWith(WOC + 'test/')));
});
