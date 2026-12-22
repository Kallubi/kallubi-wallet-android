/**
 * RC2 1.0.4 (1.12.2026): Regressionstests zu den Funden der andersartigen Prüfung RC1 (ANDERSARTIGE-PRUEFUNG-RC1.md).
 * Fälle aus dem Angreifer-/Fuzz-Harness (/workspace/andersartige-pruefung-rc1/h/attack-android.cjs, double-send-android.cjs,
 * fuzz-diff.cjs). Gegenstelle nur 127.0.0.1, Testnet, zufällige Schlüssel im Speicher – nichts geht ins Netz.
 * Neue Funktionen werden absichtlich über `any` angesprochen: so läuft die Datei auch gegen den alten Stand (rc1-104)
 * und zeigt dort, WELCHER Fall früher falsch war (Nachweis „vorher rot, nachher grün“).
 */
import { describe, test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { P2PKH, PrivateKey, Random, Transaction, UnlockingScript, Utils } from '@bsv/sdk';
import * as chain from '../src/services/chain';
import * as send from '../src/services/send';
import * as fiat from '../src/services/fiat';
import * as node from '../src/services/node';
import * as swap from '../src/services/swap';
import * as net from '../src/services/network';
import * as amount from '../src/services/amountInput';
import { errText } from '../src/i18n/errors';
import { desktopFile } from './_desktop';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const fw = require('./_rc2-fakeworld.cjs');
const W = fw.W;
const A: any = { chain, send, fiat, node, swap, amount };
const ROOT = path.join(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const priv = PrivateKey.fromRandom();
const addr = priv.toPublicKey().toAddress('testnet') as string;
const dest = PrivateKey.fromRandom().toPublicKey().toAddress('testnet') as string;
function fund(to: string, sats: number) {
  const t = new Transaction();
  t.addInput({ sourceTXID: Utils.toHex(Random(32)), sourceOutputIndex: 0, unlockingScript: new UnlockingScript(), sequence: 0xffffffff });
  t.addOutput({ satoshis: sats, lockingScript: new P2PKH().lock(to) });
  return t;
}
let world: any = null;
let oldNet: any = null;
// Hooks NUR für diese Gruppe (alle Testdateien laufen in EINEM Prozess – Netz/fetch dürfen andere Tests nicht umfärben)
describe('RC2 1.0.4 – Funde der andersartigen Prüfung RC1', () => {
before(async () => { oldNet = net.getNetwork(); net.setActiveNetwork('test'); world = await fw.start(); });
after(() => { fw.stop(); net.setActiveNetwork(oldNet); node._resetNodeCache(); });
afterEach(() => { W.override = null; net.setActiveNetwork('test'); });

// ---------- H1 ----------
test('RC2 H1: HTTP 200 OHNE unsere txid (HTML / leer / JSON-Fehler) → nie „gesendet“, sondern unklar + Nachprüfung', async () => {
  const txid = 'ab'.repeat(32);
  for (const body of ['<html><body>Bitte warten …</body></html>', '', '{"error":"Missing inputs"}', 'OK']) {
    assert.equal(chain.classifyBroadcastReply(true, 200, body, txid), 'uncertain', JSON.stringify(body));
  }
  assert.equal(chain.classifyBroadcastReply(true, 200, JSON.stringify(txid), txid), 'accepted');
  assert.equal(chain.classifyBroadcastReply(true, 200, JSON.stringify('cd'.repeat(32)), txid), 'mismatch');
  assert.equal(chain.classifyBroadcastReply(false, 400, 'transaction already in the mempool', txid), 'accepted');
  const src = fund(addr, 100000);
  const tx = new Transaction();
  tx.addInput({ sourceTransaction: src, sourceOutputIndex: 0, unlockingScriptTemplate: new P2PKH().unlock(priv) });
  tx.addOutput({ satoshis: 99950, lockingScript: new P2PKH().lock(dest) });
  await tx.sign();
  const raw = tx.toHex(); const id = tx.id('hex') as string;
  const cases: Record<string, any> = {
    html200: { body: '<html><body>Bitte warten …</body></html>', headers: { 'content-type': 'text/html' } },
    leer200: { body: '' },
    'json-fehler-200': { body: { error: 'Missing inputs' } },
    'redirect-zu-200': world.redirectTo('api.whatsonchain.com', '/v1/bsv/test/ok'),
  };
  for (const [k, r] of Object.entries(cases)) {
    W.override = (h: string, p: string) => (p.endsWith('/tx/raw') ? r : (p.endsWith('/ok') ? { body: '' } : null));
    await assert.rejects(chain.broadcastTx(raw), (e: any) => /Broadcast unklar|Umleitung|Netzwerk|fetch failed|redirect/i.test(String(e?.message)) && !String(e?.message).includes(id + ' gesendet'), k);
  }
  W.override = (h: string, p: string) => (p.endsWith('/tx/raw') ? { body: JSON.stringify(id) } : null);
  assert.equal(await chain.broadcastTx(raw), id);
});

test('RC2 H1 Parität: Broadcast-Einordnung Android = Desktop für 400 zufällige/feindliche Antworten', () => {
  const f = desktopFile('wallet-core.cjs', true);
  if (!f) return;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const core = require(f);
  const txid = 'ef'.repeat(32);
  const bodies = ['', ' ', '<html>', 'OK', '{"error":"x"}', JSON.stringify(txid), txid.toUpperCase(), 'cd'.repeat(32), 'txn-already-known', 'Transaction already in the mempool', 'already known', 'transaction already exists', '257: txn-already-in-mempool', 'Missing inputs', 'null', '"' + txid + '"\n'];
  let n = 0;
  for (const b of bodies) for (const [ok, st] of [[true, 200], [true, 201], [false, 400], [false, 409], [false, 429], [false, 500], [false, 503], [false, 404]] as const) {
    assert.equal(chain.classifyBroadcastReply(ok, st, b, txid), core.classifyBroadcastReply(ok, st, b, txid), JSON.stringify([ok, st, b])); n++;
  }
  assert.ok(n >= 100);
});

// ---------- M1 ----------
test('RC2 M1: doppelt tippen (zwei sendBsv mit denselben Daten) → nur EINE Zahlung geht raus', async () => {
  const list: any[] = [];
  for (let i = 0; i < 2; i++) { const t = fund(addr, 100000); W.raw.set(t.id('hex'), t.toHex()); list.push({ tx_hash: t.id('hex'), tx_pos: 0, value: 100000 }); }
  W.our.add(addr); W.utxos.set(addr, list);
  const sent: string[] = [];
  W.override = (h: string, p: string, m: string, b: any) => {
    if (p.endsWith('/tx/raw')) { const tx = Transaction.fromHex(b.txhex); sent.push(tx.id('hex') as string); return { body: JSON.stringify(tx.id('hex')) }; }
    return null;
  };
  const ticket = typeof A.send.newSendTicket === 'function' ? A.send.newSendTicket() : undefined; // EINE Bestätigung
  const params: any = { mnemonic: priv.toWif(), path: 'wif', fromAddress: addr, toAddress: dest, amountBsv: 0.0005, recipients: [{ address: dest, sats: 50000 }], reservedSats: 0, ticket };
  const r = await Promise.allSettled([send.sendBsv(params), send.sendBsv(params)]);
  assert.equal(sent.length, 1, 'Broadcasts beim Mock: ' + sent.length + ' (RC1: 2 verschiedene Zahlungen)');
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  const bad = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
  assert.match(errText('DE', bad.reason), /vorbereitete Transaktion|erneut/);
  assert.match(errText('EN', bad.reason), /prepared|again/i);
  // ohne Bestätigung (kein Ticket) → nichts
  const before = sent.length;
  await assert.rejects(send.sendBsv({ ...params, ticket: undefined }));
  assert.equal(sent.length, before);
  // UI: Sperre beim ersten Tipp + Ticket beim Öffnen der Bestätigung (Senden UND Swap-Bezahlen)
  const s1 = read('src/app/(tabs)/send.tsx'); const s2 = read('src/features/swap/SwapScreen.tsx');
  assert.match(s1, /if \(sendingRef\.current\) return;/); assert.match(s1, /sendTicket\.current = newSendTicket\(\)/);
  assert.match(s2, /if \(payingRef\.current\) return;/); assert.match(s2, /payTicket\.current = newSendTicket\(\)/);
  W.utxos.delete(addr);
});

// ---------- M2 ----------
test('RC2 M2: Kurs 0,000000001 / 1e12 abgewiesen; Quellen widersprechen → kein Kurs; Fiat-EINGABE nur mit bestätigtem Kurs', async () => {
  net.setActiveNetwork('main');
  const cg = (eur: any, usd: any, woc: any) => (h: string, p: string) => (h === 'api.coingecko.com' ? { body: { 'bitcoin-cash-sv': { eur, usd } } } : (p.includes('/exchangerate') ? { body: { rate: woc } } : null));
  W.override = cg(1e-9, 1e-9, -1); assert.equal(await fiat.fetchPrices(), null);
  W.override = cg(1e12, 1e12, -1); assert.equal(await fiat.fetchPrices(), null);
  W.override = cg(40, 45, 4.5); assert.equal(await fiat.fetchPrices(), null, 'Quellen weichen 10x ab → „Kurs unsicher“');
  W.override = cg(40, 45, 45);
  const ok: any = await fiat.fetchPrices();
  assert.equal(ok?.USD, 45); assert.equal(ok?.checked, true);
  W.override = (h: string) => (h === 'api.coingecko.com' ? { status: 500, body: 'x' } : null);
  const one: any = await fiat.fetchPrices();
  assert.equal(one?.checked, false, 'nur eine Quelle → nicht bestätigt');
  assert.equal(amount.fiatRateFor('usd', one, true), null, 'keine Fiat-Eingabe mit nur einer Quelle');
  assert.equal(amount.fiatRateFor('usd', ok, true), 45);
  assert.equal(amount.fiatRateFor('usd', { EUR: 1e-9, USD: 1e-9, at: 1, source: 'coingecko', checked: true } as any, true), null);
  assert.equal(amount.AMOUNT_ERR_TEXT.price[0], 'Kein bestätigter Kurs – Betrag in sats oder BSV eingeben.');
  assert.equal(amount.AMOUNT_ERR_TEXT.price[1], 'No confirmed price – enter the amount in sats or BSV.');
});

test('RC2 M2 Parität: Kurs-Regeln Android = Desktop (Grenzen, Abweichung, bestätigt)', () => {
  const f = desktopFile('wallet-price.cjs');
  if (!f) return;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const P = require(f);
  for (const v of [45, '45', '45.12', 0.5, 0.49, 1e6, 1e6 + 1, 1e-9, -1, '1e5', '0x10', true, null, [5], '']) {
    const a = A.fiat.parseWocUsd({ rate: v }, 1); let d: any = null; try { d = P.parseWocUsd({ rate: v }, 1); } catch { d = null; }
    assert.equal(a === null, d === null, 'WoC ' + JSON.stringify(v));
  }
  for (const [c, w] of [[45, 45], [45, 54], [45, 56.3], [45, 36], [45, 37.6], [45, null], [null, 45], [null, null]] as const) {
    const ca = c == null ? null : A.fiat.parsePrices({ 'bitcoin-cash-sv': { eur: c * 0.9, usd: c } }, 1);
    const wa = w == null ? null : A.fiat.parseWocUsd({ rate: w }, 1);
    let cd: any = null; try { cd = c == null ? null : P.parseCoinGecko({ 'bitcoin-cash-sv': { eur: c * 0.9, usd: c } }, 1); } catch { cd = null; }
    let wd: any = null; try { wd = w == null ? null : P.parseWocUsd({ rate: w }, 1); } catch { wd = null; }
    const ra = A.fiat.combinePrices(ca, wa);
    let rd: any; try { rd = P.combinePrices(cd, wd); } catch { rd = null; }
    assert.equal(ra === null, rd === null, JSON.stringify([c, w]));
    if (ra) assert.equal(ra.checked, rd.checked, JSON.stringify([c, w]));
  }
});

// ---------- M3 ----------
test('RC2 M3: Saldo-Feld fehlt / null / true / Text / [5] / doppelt-widersprüchlich → „Saldo unbekannt“, nie 0 oder 1', async () => {
  const cases: Record<string, any> = {
    fehlt: [{ address: addr }], null: [{ address: addr, confirmed: null, balance: null }], true: [{ address: addr, confirmed: true }],
    text: [{ address: addr, confirmed: '100' }], exponent: [{ address: addr, confirmed: '1e5' }], hex: [{ address: addr, confirmed: '0x10' }],
    array: [{ address: addr, confirmed: [5] }], 'doppelt-widerspruch': [{ address: addr, confirmed: 5 }, { address: addr, confirmed: 7 }],
  };
  W.utxos.set(addr, [{ tx_hash: 'ab'.repeat(32), tx_pos: 0, value: 100000 }]);
  for (const [k, body] of Object.entries(cases)) {
    W.override = (h: string, p: string) => (p.includes('/confirmed/balance') && !p.includes('unconfirmed') ? { body } : null);
    await assert.rejects(chain.fetchAddressBalanceSats(addr), Error, k);
  }
  W.override = null;
  assert.equal(await chain.fetchAddressBalanceSats(addr), 100000);
  W.utxos.delete(addr);
});

test('RC2 M3 Parität: Zahlenregel und Feldwahl Android = Desktop (Fuzz)', () => {
  const f = desktopFile('wallet-chain.cjs', true);
  if (!f) return;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const C = require(f);
  const vals: any[] = [0, 1, 5, 100000, -5, 1.5, 1e20, 2100000000000000, 2100000000000001, '100', '1e5', '0x10', true, false, null, undefined, [5], {}, NaN, Infinity, ''];
  const ok = (fn: () => any) => { try { fn(); return true; } catch { return false; } };
  for (const v of vals) {
    for (const e of [{ confirmed: v }, { balance: v }, { balance: { confirmed: v } }, {}]) {
      const pa = A.chain.pickBal ? A.chain.pickBal(e, 'confirmed') : undefined; const pd = C.pickBal(e, 'confirmed');
      assert.ok(Object.is(pa, pd) || (Array.isArray(pa) && Array.isArray(pd)), 'pickBal ' + JSON.stringify(e));
    }
    assert.equal(ok(() => { const n = A.chain.num(v); if (n < 0) throw new Error('x'); return n; }), ok(() => C.satsStrict(v)), 'confirmed ' + String(v));
  }
});

// ---------- M5 ----------
test('RC2 M5: 50 MB ohne Länge (UTXO, Kurs, Node-Status, Swap) → abgewiesen, ohne Speicherexplosion', async () => {
  const g: any = global as any;
  if (g.gc) g.gc();
  const m0 = process.memoryUsage().rss;
  W.override = (h: string, p: string) => (p.includes('/unspent/all') ? { stream: 50 << 20 } : null);
  await assert.rejects(chain.fetchAddressUtxos(addr), /zu groß|Unerwartete|unknown|unbekannt/i);
  node._resetNodeCache();
  W.override = (h: string) => (h === 'status.kallubi-bsv-explorer.de' ? { stream: 50 << 20 } : null);
  const st = await node.getSyncStatus((u: string, i: any) => globalThis.fetch(u, i), true);
  assert.equal(st.available, false);
  node._resetNodeCache();
  net.setActiveNetwork('main');
  W.override = (h: string) => (h === 'api.coingecko.com' || h === 'api.whatsonchain.com' ? { stream: 50 << 20 } : null);
  assert.equal(await fiat.fetchPrices(), null);
  const cl = swap.createSwapClient((u: string, i: any) => globalThis.fetch(u, i), 'https://swap.kallubi-bsv-explorer.de/v1');
  W.override = (h: string) => (h === 'swap.kallubi-bsv-explorer.de' ? { stream: 200 << 20 } : null);
  await assert.rejects(cl.quote('btc', 'bsv', '0.01'));
  const grow = (process.memoryUsage().rss - m0) / 1e6;
  assert.ok(grow < 150, 'Speicher wuchs um ' + Math.round(grow) + ' MB');
  // Länge lügt (content-length riesig) → sofort abgewiesen
  net.setActiveNetwork('test');
  W.override = (h: string, p: string) => (p.includes('/confirmed/balance') && !p.includes('unconfirmed') ? { headers: { 'content-length': '999999999' }, body: '[]' } : null);
  await assert.rejects(chain.fetchAddressBalanceSats(addr));
});

test('RC2 M5: Umleitung auf Angreifer-Daten (Saldo 2,1e15) wird abgelehnt', async () => {
  W.override = (h: string, p: string) => (p.includes('/evilbal') ? { body: [{ address: addr, confirmed: 2100000000000000 }] } : (p.includes('/confirmed/balance') && !p.includes('unconfirmed') ? world.redirectTo('api.whatsonchain.com', '/v1/bsv/test/evilbal') : null));
  await assert.rejects(chain.fetchAddressBalanceSats(addr));
  W.override = (h: string, p: string) => (h === 'evil.example' ? { body: [{ address: addr, confirmed: 2100000000000000 }] } : (p.includes('/confirmed/balance') && !p.includes('unconfirmed') ? world.redirectTo('evil.example', '/x') : null));
  await assert.rejects(chain.fetchAddressBalanceSats(addr));
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const H = require('../src/services/httpSafe');
  assert.throws(() => H.assertNoRedirect('https://api.whatsonchain.com/v1/x', { url: 'https://evil.example/x' }), /Umleitung abgelehnt/);
  assert.throws(() => H.assertNoRedirect('https://api.whatsonchain.com/v1/x', { url: 'https://api.whatsonchain.com/v1/y', redirected: true }), /Umleitung abgelehnt/);
  assert.match(errText('EN', new Error('Umleitung abgelehnt')), /redirected/);
});

// ---------- N1 ----------
test('RC2 N1: Wiederherstellung ohne Funde → erst Häkchen „Ich weiß, dass diese Wallet leer ist“, Hinweis Wort-Reihenfolge (DE/EN = Desktop)', () => {
  const r4 = read('src/i18n/r4.ts'); const rs = read('src/app/restore.tsx');
  assert.match(r4, /rsEmptyOk: 'Ich weiß, dass diese Wallet leer ist – trotzdem wiederherstellen'/);
  assert.match(r4, /rsEmptyOk: 'I know this wallet is empty – restore anyway'/);
  assert.match(r4, /Stimmen die Wörter und ihre Reihenfolge\?/);
  assert.match(r4, /are the words right and in the right order\?/);
  assert.match(rs, /plan\.empty \? <Check testID="restore-empty-ok"/);
  assert.match(rs, /disabled=\{plan\.empty && !emptyOk\}/);
  assert.match(rs, /if \(plan\.empty && !emptyOk\) \{ setErr/);
  const f = desktopFile('ui-r5-restore.js');
  if (f) {
    const d = fs.readFileSync(f, 'utf8');
    for (const t of ['Ich weiß, dass diese Wallet leer ist – trotzdem wiederherstellen', 'I know this wallet is empty – restore anyway']) assert.ok(d.includes(t), 'Desktop: ' + t);
  }
});

// ---------- N2 / N3 ----------
test('RC2 N2/N3: BTC/BCH/LTC/ETH/P2SH-Adresse → klare Meldung; leere Adresse ohne „(leer)“ im Englischen (= Desktop)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const K = require('../src/services/addressKind');
  net.setActiveNetwork('main');
  const cases: Record<string, string> = { 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq': 'BTC', 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a': 'BCH', 'qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a': 'BCH', 'ltc1qg82tf2kn8ws9n2hk7rgxaukzvpk0wkqxjmpd4e': 'LTC', '0x57f31ad4b64095347F87eDB1675566DAfF5EC886': 'ETH' };
  for (const [a, c] of Object.entries(cases)) {
    const p = K.addressProblem(a, 'main');
    assert.ok(p && p.code === 'foreign' && String(p.label).includes(c), a);
    assert.throws(() => send.validateRecipients([{ address: a, sats: 1000 }]), /ADDR_FOREIGN/);
  }
  const ep = (fn: () => any) => { try { fn(); return null; } catch (e) { return e; } };
  const e3 = ep(() => send.validateRecipients([{ address: '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', sats: 1000 }]));
  assert.match(errText('DE', e3), /P2SH/); assert.match(errText('EN', e3), /P2SH/);
  const e0 = ep(() => send.validateRecipients([{ address: '', sats: 1000 }]));
  assert.ok(e0);
  assert.doesNotMatch(errText('EN', e0), /leer|:\s*$/);
  assert.match(errText('EN', new Error('ADDR_FOREIGN: BTC')), /^This is not a BSV address \(looks like BTC\)/);
  assert.match(errText('DE', new Error('ADDR_FOREIGN: BTC')), /^Das ist keine BSV-Adresse \(sieht nach BTC aus\)/);
});

test('RC2 N2 Parität: Adress-Einordnung Android = Desktop (Fuzz über Base58-Versionen und fremde Formate)', () => {
  const f = desktopFile('ui-helpers.js');
  if (!f) return;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const KH = require(f); const K = require('../src/services/addressKind');
  const out: string[] = ['', ' ', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a', 'qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a', 'ltc1qg82tf2kn8ws9n2hk7rgxaukzvpk0wkqxjmpd4e', '0x57f31ad4b64095347F87eDB1675566DAfF5EC886', 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW', 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', '2N2JD6wb56AfK4tfmM6PwdVmoYk2dCKf4Br', 'LZ3qLYd3TwBQmNXHjGxcLRAomsVbBVsTEt', 'MQMcJhpWHYVeQArcZR3sBgyPZxxRtnH441', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', 'n1M8ZVQtL7QoFvGMg24D6b2ojWvFXCGpoS', 'bitcoincash:qq…'];
  for (let v = 0; v < 256; v += 3) out.push(Utils.toBase58Check(Array.from(Random(20)), [v]));
  for (const a of out) for (const n of ['main', 'test'] as const) {
    assert.deepEqual(K.addressProblem(a, n), KH.addressProblem(a, n), a + ' ' + n);
    assert.equal(K.addressErrorCode(a, n), KH.addressErrorCode(a, n), a + ' ' + n);
  }
});

// ---------- N7 ----------
test('RC2 N7: Knoten-Status – Blöcke > Header, Zahlen als Text, Testnet → nicht „synchron“ (= Desktop)', async () => {
  const st: Record<string, any> = { 'blocks>headers': { synced: true, chain: 'main', blocks: 1e9, headers: 1 }, 'blocks-text': { synced: true, chain: 'main', blocks: '10', headers: '10' }, 'synced-text': { synced: 'true', chain: 'main', blocks: 10, headers: 10 }, 'synced-testnet': { synced: true, chain: 'test', blocks: 10, headers: 10 } };
  for (const [k, b] of Object.entries(st)) {
    assert.equal(node.isSynced(b, 'main'), false, k);
    node._resetNodeCache(); W.override = (h: string) => (h === 'status.kallubi-bsv-explorer.de' ? { body: b } : null);
    assert.equal((await node.getSyncStatus((u: string, i: any) => globalThis.fetch(u, i), true)).synced, false, k);
  }
  assert.equal(node.isSynced({ synced: true, chain: 'main', blocks: 10, headers: 10 }, 'main'), true);
  node._resetNodeCache();
  const f = desktopFile('wallet-node.cjs', true);
  if (f) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const D = require(f);
    for (const b of [...Object.values(st), { synced: true, chain: 'main', blocks: 10, headers: 10 }, { synced: true, chain: 'main', blocks: 9, headers: 10 }, { synced: true, chain: 'main', blocks: 8, headers: 10 }, { synced: true, chain: 'main', blocks: 10, headers: 2e8 }])
      assert.equal(node.isSynced(b, 'main'), D.isSynced(b, 'main'), JSON.stringify(b));
  }
});
});
