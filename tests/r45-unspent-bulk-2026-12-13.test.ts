/** 1.0.5: UTXO-Listen vieler Adressen in einem Rutsch (20 je Anfrage), streng geprüft, mit Rückfall. Ohne Netz: fetch ist eine Attrappe. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchAddressUtxosRawBulk, _bulkState, resetNodeBreaker } from '../src/services/chain';
import { getNetwork, setActiveNetwork } from '../src/services/network';

const NODE = 'https://node.kallubi-bsv-explorer.de/v1/bsv/main';
const WOC = 'https://api.whatsonchain.com/v1/bsv/';
const T1 = 'aa'.repeat(32);
const BASE = '1KFHE7w8BhaENAswwryaoccDb6qcT6DbY';
const CH = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const addrs = (n: number) => Array.from({ length: n }, (_, i) => BASE + CH[i]!);
const real = globalThis.fetch;
const netBefore = getNetwork();
const restore = () => { globalThis.fetch = real; setActiveNetwork(netBefore); };
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const entry = (a: string, value: number) => ({ address: a, unspent: [{ txid: T1, vout: 0, value, height: 5, spentInMempool: false }], truncated: false });
function fake(handler: (url: string, init: RequestInit) => Response | Promise<Response>): { url: string; body: any }[] {
  const calls: { url: string; body: any }[] = [];
  globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    return handler(url, init ?? {});
  }) as typeof fetch;
  return calls;
}

test('Bulk-UTXOs: 25 Adressen = 2 Anfragen (20 + 5), je Adresse die richtige Liste', async (t) => {
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: geschlossener Schalter je Test
  const keep = _bulkState.offUntil; // Zustand anderer Tests im selben Prozess nicht verändern
  t.after(() => { restore(); _bulkState.offUntil = keep; });
  setActiveNetwork('main');
  _bulkState.offUntil = 0;
  const list = addrs(25);
  const calls = fake((url, init) => {
    assert.ok(url === NODE + '/addresses/unspent', url);
    return json(JSON.parse(String(init.body)).addresses.map((a: string) => entry(a, 1000 + list.indexOf(a))));
  });
  const m = await fetchAddressUtxosRawBulk(list);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((c) => c.body.addresses.length).sort((a, b) => a - b), [5, 20]);
  assert.equal(m.size, 25);
  assert.equal(m.get(list[7]!)![0]!.value, 1007);
  assert.equal(calls.filter((c) => c.url.startsWith(WOC)).length, 0);
});

test('Bulk-UTXOs: unvollständige oder fehlerhafte Antwort wird nie als Teilliste benutzt → je Adresse einzeln', async (t) => {
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: geschlossener Schalter je Test
  const keep = _bulkState.offUntil; // Zustand anderer Tests im selben Prozess nicht verändern
  t.after(() => { restore(); _bulkState.offUntil = keep; });
  setActiveNetwork('main');
  _bulkState.offUntil = 0;
  const list = addrs(3);
  const calls = fake((url, init) => {
    if (url === NODE + '/addresses/unspent') return json(JSON.parse(String(init.body)).addresses.slice(0, 2).map((a: string) => entry(a, 500)));
    const a = url.split('/address/')[1]!.split('/')[0]!;
    return json(entry(a, 700));
  });
  const m = await fetchAddressUtxosRawBulk(list);
  assert.equal(m.size, 3);
  for (const a of list) assert.equal(m.get(a)![0]!.value, 700);
  assert.equal(calls.filter((c) => c.url.includes('/address/')).length, 3);
});

test('Bulk-UTXOs: Fehlereintrag in der Antwort → je Adresse einzeln', async (t) => {
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: geschlossener Schalter je Test
  const keep = _bulkState.offUntil; // Zustand anderer Tests im selben Prozess nicht verändern
  t.after(() => { restore(); _bulkState.offUntil = keep; });
  setActiveNetwork('main');
  _bulkState.offUntil = 0;
  const list = addrs(2);
  fake((url, init) => {
    if (url === NODE + '/addresses/unspent') return json(JSON.parse(String(init.body)).addresses.map((a: string) => ({ address: a, error: 'x' })));
    return json(entry(url.split('/address/')[1]!.split('/')[0]!, 321));
  });
  const m = await fetchAddressUtxosRawBulk(list);
  assert.equal(m.get(list[1]!)![0]!.value, 321);
});

test('Bulk-UTXOs: Route unbekannt (404) → je Adresse einzeln', async (t) => {
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: geschlossener Schalter je Test
  const keep = _bulkState.offUntil; // Zustand anderer Tests im selben Prozess nicht verändern
  t.after(() => { restore(); _bulkState.offUntil = keep; });
  setActiveNetwork('main');
  _bulkState.offUntil = 0;
  const list = addrs(2);
  fake((url) => url === NODE + '/addresses/unspent' ? json({ error: 'nf' }, 404) : json(entry(url.split('/address/')[1]!.split('/')[0]!, 99)));
  const m = await fetchAddressUtxosRawBulk(list);
  assert.equal(m.size, 2);
  assert.equal(m.get(list[0]!)![0]!.value, 99);
});

test('Bulk-UTXOs: eigene API ganz ausgefallen → WhatsOnChain je Adresse als stiller Rückfall', async (t) => {
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: geschlossener Schalter je Test
  const keep = _bulkState.offUntil; // Zustand anderer Tests im selben Prozess nicht verändern
  t.after(() => { restore(); _bulkState.offUntil = keep; });
  setActiveNetwork('main');
  _bulkState.offUntil = 0;
  const list = addrs(2);
  const calls = fake((url) => {
    if (url.startsWith(NODE)) return json({ error: 'boom' }, 500);
    return json({ result: [{ tx_hash: T1, tx_pos: 1, value: 4321, height: 9 }] });
  });
  const m = await fetchAddressUtxosRawBulk(list);
  assert.equal(m.get(list[0]!)![0]!.value, 4321);
  assert.ok(calls.some((c) => c.url.startsWith(WOC)));
});

test('Bulk-UTXOs: ungültige Adresse wird abgelehnt, bevor etwas gesendet wird', async (t) => {
  resetNodeBreaker(); // 1.0.5 schneller Rückfall: geschlossener Schalter je Test
  t.after(restore);
  setActiveNetwork('main');
  const calls = fake(() => json([]));
  await assert.rejects(fetchAddressUtxosRawBulk(['../evil']));
  assert.equal(calls.filter((c) => c.url.startsWith(NODE)).length, 0);
});
