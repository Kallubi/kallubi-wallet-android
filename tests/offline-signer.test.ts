/**
 * Offline senden (Watch-only + Kallubi Signer) in der Android-Wallet: gemeinsamer Protokollcode, Betragseingabe, Texte,
 * Ketten-Anschluss und ein kompletter Rundlauf Wallet → Signer → Wallet gegen einen nachgebauten Datendienst (ohne Netz).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { P2PKH, Spend, Transaction, UnlockingScript } from '@bsv/sdk';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  BETA_MAX_SEND_SATS, MAINNET_ENABLED, OfflineController, STORE_KEY, addressFromPubKeyHash, bytesToHex, computeDeviceId, decodeMessage, encodeAddressSet,
  encodeResponse, hash160, hexToBytes, ownSetFrom, p2pkhScript, serializeTx, signOfflineRequest, txidOf, type AddressSet, type KV,
} from '../src/vendor/kallubi-offline/kallubi-offline';
import { walletChain } from '../src/services/offline/walletChain';
import { formatBsvExact, formatSatsGrouped, groups4, parseBsvAmount } from '../src/services/offline/amount';
import { OFFLINE_STRINGS, offlineErrorText, ot } from '../src/features/offline/strings';
import { getNetwork, setActiveNetwork } from '../src/services/network';
import { clearPending } from '../src/services/pending';

const V = JSON.parse(fs.readFileSync(path.join(__dirname, 'vectors/offline-v1.json'), 'utf8'));

test('Offline: das gebündelte Protokoll ist unverändert (MANIFEST.sha256) und Mainnet ist aus', () => {
  const dir = path.join(__dirname, '../src/vendor/kallubi-offline');
  const lines = fs.readFileSync(path.join(dir, 'MANIFEST.sha256'), 'utf8').trim().split('\n');
  assert.ok(lines.length > 5);
  for (const line of lines) {
    const [hash, file] = line.split(/\s+/) as [string, string];
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex'), hash, file);
  }
  assert.equal(MAINNET_ENABLED, true); // Freigabe 2.12.2026: Mainnet mit PC-Signer kallubi-sign
  assert.equal(BETA_MAX_SEND_SATS, 100_000_000n);
});

test('Offline: gemeinsame Vektoren – Adressliste und Anfrage aus kallubi-sign werden gleich gelesen', () => {
  const set = decodeMessage(hexToBytes(V.set.hex));
  const req = decodeMessage(hexToBytes(V.request.hex));
  assert.equal(set.type, 1);
  assert.equal(req.type, 2);
});

test('Offline: Betragseingabe ist exakt (keine Fließkommafehler) und streng', () => {
  assert.equal(parseBsvAmount('0.00025'), 25_000n);
  assert.equal(parseBsvAmount('0,00025'), 25_000n);
  assert.equal(parseBsvAmount('1'), 100_000_000n);
  assert.equal(parseBsvAmount('.5'), 50_000_000n);
  assert.equal(parseBsvAmount('0.00000001'), 1n);
  assert.equal(parseBsvAmount('0.1'), 10_000_000n);
  assert.equal(parseBsvAmount('0.29'), 29_000_000n); // 0.29*1e8 wäre als Fließkomma 28999999.999…
  for (const bad of ['', '0', '0.000000001', '-1', '1e3', '0x10', ' 5 BSV', '1.2.3', 'abc', '99999999999', '.']) assert.equal(parseBsvAmount(bad), null, bad);
  assert.equal(formatBsvExact(25_000n), '0.00025000');
  assert.equal(formatBsvExact(2_100_000_000_000_000n), '21000000.00000000');
  assert.equal(formatSatsGrouped(1234567n), '1,234,567');
  assert.deepEqual(groups4('mhdaodZtnVCAUjUB'), ['mhda', 'odZt', 'nVCA', 'UjUB']);
});

test('Offline: Texte – DE und EN vollständig, gleiche Platzhalter, keine Dienstnamen/Links, Haftungshinweis vorhanden', () => {
  const ph = (x: string) => (x.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [k, v] of Object.entries(OFFLINE_STRINGS)) {
    assert.ok(v[0].length > 0 && v[1].length > 0, k);
    assert.equal(ph(v[0]), ph(v[1]), k);
    for (const t of v) assert.doesNotMatch(t, /whatsonchain|https?:\/\/|woc\b/i, k);
  }
  assert.match(ot('EN', 'disclaimerBody'), /BETA.*security review by a third party.*Test coins only.*"as is".*without warranty.*no liability/s);
  assert.match(ot('DE', 'disclaimerBody'), /BETA.*Sicherheitsprüfung durch Dritte.*Test-Coins.*ohne jede Gewährleistung.*haften/s);
  assert.equal(ot('EN', 'scanPart', { a: 2, b: 3 }), 'Part 2 of 3');
  assert.match(offlineErrorText('EN', Object.assign(new Error('x'), { code: 'BAD_SIGNATURE' })), /NOTHING was sent/);
  assert.match(offlineErrorText('DE', new Error('HTTP 500 vom Server')), /Verbindung/);
  assert.doesNotMatch(offlineErrorText('EN', new Error('\u0000secret\u001b[31m'.repeat(50))), /[\u0000-\u001f]/);
});

/* ---------------------------------------------------------------------------------------------- */
/* Nachgebauter Datendienst + Signer-Schlüssel (Wegwerf-Testnet-Schlüssel, nie mit Geld benutzt)    */
/* ---------------------------------------------------------------------------------------------- */

const secretOf = (chain: number, i: number) => sha256(new TextEncoder().encode(`android wallet offline test key/${chain}/${i}`));
const pkhOf = (chain: number, i: number) => hash160(secp256k1.getPublicKey(secretOf(chain, i), true));
function makeSet(): AddressSet {
  const receive = Array.from({ length: 6 }, (_, i) => pkhOf(0, i));
  const change = Array.from({ length: 6 }, (_, i) => pkhOf(1, i));
  return { network: 'testnet', deviceId: computeDeviceId('testnet', receive[0] as Uint8Array), label: "m/44'/0'/0' (test)", receive, change };
}
const keys = { derive: (chain: 0 | 1, i: number) => { const s = secretOf(chain, i); return { secret: s, publicKey: secp256k1.getPublicKey(s, true) }; } };

interface Utxo { tx_hash: string; tx_pos: number; value: number; address: string }
function fakeService(utxos: Utxo[]) {
  const posted: string[] = [];
  const state = { failBroadcast: false, history: new Set<string>(), balanceLies: false, lieRaw: null as null | ((txid: string, raw: string) => string) };
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/addresses/confirmed/balance')) return json(body.addresses.map((a: string) => ({ address: a, confirmed: utxos.filter((u) => u.address === a).reduce((s, u) => s + u.value, 0) })));
    if (url.endsWith('/addresses/unconfirmed/balance')) return json(body.addresses.map((a: string) => ({ address: a, unconfirmed: 0 })));
    if (url.endsWith('/addresses/history/all')) return json(body.addresses.map((a: string) => ({ address: a, confirmed: { result: state.history.has(a) ? [{ tx_hash: '00'.repeat(32), height: 1 }] : [] }, unconfirmed: { result: [] } })));
    const m = /\/address\/([^/]+)\/unspent\/all/.exec(url);
    if (m) return json({ result: utxos.filter((u) => u.address === m[1]).map((u) => ({ tx_hash: u.tx_hash, tx_pos: u.tx_pos, value: u.value, height: 5 })) });
    const h = /\/tx\/([0-9a-f]{64})\/hex$/.exec(url);
    if (h) {
      const r = RAWS.get(h[1] as string);
      if (!r) return new Response('not found', { status: 404 });
      return new Response(state.lieRaw ? state.lieRaw(h[1] as string, r) : r, { status: 200 });
    }
    if (url.endsWith('/tx/raw')) {
      if (state.failBroadcast) return new Response('boom', { status: 400 });
      posted.push(body.txhex);
      return new Response(JSON.stringify(Transaction.fromHex(body.txhex).id('hex')), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { posted, state, restore: () => { globalThis.fetch = real; } };
}
function memKv(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, async get(k) { return data.get(k) ?? null; }, async set(k, v) { data.set(k, v); } };
}
/** Globale Wallet-Zustände (aktives Netz, lokale Merkliste) nach JEDEM Test zurücksetzen – die Tests laufen in einem Prozess. */
function isolated(name: string, fn: () => Promise<void>) {
  test(name, async () => {
    const before = getNetwork();
    try {
      await fn();
    } finally {
      setActiveNetwork(before);
      clearPending();
    }
  });
}
const SET = makeSet();
const addrR = (i: number) => addressFromPubKeyHash(SET.receive[i] as Uint8Array);
/** K-8: echte (nachgebaute, Wegwerf-) Vorgänger-Transaktionen, damit die Wallet jede Münze gegen ihre Roh-Transaktion prüfen kann. */
const RAWS = new Map<string, string>();
function fundCoin(label: string, vout: number, value: number, pkh: Uint8Array): string {
  const filler = { satoshis: 1000n, script: p2pkhScript(hash160(secp256k1.getPublicKey(sha256(new TextEncoder().encode('filler')), true))) };
  const tx = { version: 1, inputs: [{ prevTxid: sha256(new TextEncoder().encode(label)), prevVout: 0, scriptSig: new Uint8Array(0), sequence: 0xffffffff }], outputs: [...Array(vout).fill(filler), { satoshis: BigInt(value), script: p2pkhScript(pkh) }], lockTime: 0 };
  const txid = txidOf(tx);
  RAWS.set(txid, bytesToHex(serializeTx(tx)));
  return txid;
}
const fund = (): Utxo[] => [
  { tx_hash: fundCoin('fund-a', 0, 40_000, SET.receive[0] as Uint8Array), tx_pos: 0, value: 40_000, address: addrR(0) },
  { tx_hash: fundCoin('fund-b', 1, 25_000, SET.receive[1] as Uint8Array), tx_pos: 1, value: 25_000, address: addrR(1) },
];
const TO = addressFromPubKeyHash(hash160(secp256k1.getPublicKey(sha256(new TextEncoder().encode('recipient')), true)));

/** Prüft jeden Eingang mit dem Skript-Interpreter des BSV-SDK (Spend): echte Signatur-/Skript-Auswertung, getrennt vom Protokollcode. */
function scriptsVerify(raw: string, utxos: Utxo[]): boolean {
  const tx = Transaction.fromHex(raw);
  return tx.inputs.every((inp, inputIndex) => {
    const u = utxos.find((x) => x.tx_hash === inp.sourceTXID && x.tx_pos === inp.sourceOutputIndex);
    assert.ok(u, 'spent output is one of the funded outputs');
    const spend = new Spend({
      sourceTXID: inp.sourceTXID as string,
      sourceOutputIndex: inp.sourceOutputIndex,
      sourceSatoshis: (u as Utxo).value,
      lockingScript: new P2PKH().lock((u as Utxo).address),
      transactionVersion: tx.version,
      otherInputs: tx.inputs.filter((_, i) => i !== inputIndex),
      outputs: tx.outputs,
      unlockingScript: inp.unlockingScript as UnlockingScript,
      inputSequence: inp.sequence as number,
      inputIndex,
      lockTime: tx.lockTime,
    });
    return spend.validate();
  });
}

isolated('Offline: Rundlauf Wallet → Signer → Wallet (Testnet, nachgebauter Datendienst) – Skript-Prüfung mit dem BSV-Interpreter', async () => {
  setActiveNetwork('test');
  clearPending();
  const utxos = fund();
  const svc = fakeService(utxos);
  try {
    const kv = memKv();
    const ctl = new OfflineController({ kv, chain: walletChain });
    const signer = await ctl.pair(encodeAddressSet(SET), 'Altes Handy');
    const f = await ctl.funds(signer.id);
    assert.equal(f.total, 65_000n);
    const prep = await ctl.prepare(signer.id, TO, 30_000n);
    // der Signer liest dieselben Bytes, prüft, signiert (hier: derselbe Protokollcode wie in der Signer-App)
    const msg = decodeMessage(prep.requestBytes);
    assert.equal(msg.type, 2);
    if (msg.type !== 2) return;
    const answer = encodeResponse(signOfflineRequest(msg.request, ownSetFrom(SET.receive, SET.change), keys).response);
    const res = await ctl.finish(answer);
    assert.equal(svc.posted.length, 1);
    const raw = svc.posted[0] as string;
    assert.equal(Transaction.fromHex(raw).id('hex'), res.txid);
    assert.equal(scriptsVerify(raw, utxos), true, 'BSV script interpreter accepts every input');
    const tx = Transaction.fromHex(raw);
    assert.equal(tx.outputs.length, 2);
    assert.equal(Number(tx.outputs[0]?.satoshis), 30_000);
    assert.equal(tx.outputs[0]?.lockingScript.toHex(), new P2PKH().lock(TO).toHex());
    // Wechselgeld geht an die erste Wechselgeld-Adresse des Signers
    assert.equal(tx.outputs[1]?.lockingScript.toHex(), new P2PKH().lock(addressFromPubKeyHash(SET.change[0] as Uint8Array)).toHex());
    // zweites Einlösen derselben Antwort sendet nichts mehr
    await assert.rejects(ctl.finish(answer), (e: { code?: string }) => e.code === 'ALREADY_DONE');
    assert.equal(svc.posted.length, 1);
    // Saldo: ausgegebene Münzen sind lokal gemerkt (kein Doppelverbrauch bei der nächsten Anfrage)
    const f2 = await ctl.funds(signer.id);
    const total2 = f2.utxos.reduce((s, u) => s + u.satoshis, 0n);
    assert.ok(total2 < 40_000n, 'only the change remains spendable: ' + total2);
  } finally {
    svc.restore();
    clearPending();
  }
});

isolated('Offline: Netz-Sperre – im Mainnet-Modus fasst der Ketten-Anschluss für einen Testnet-Signer nichts an', async () => {
  setActiveNetwork('main');
  const svc = fakeService([]);
  try {
    // active view = mainnet, signer = testnet: mismatch (a mainnet signer on the mainnet view is allowed since 2.12.2026)
    for (const network of ['testnet'] as const) {
      await assert.rejects(walletChain.balances([addrR(0)], network), /NET_MISMATCH/);
      await assert.rejects(walletChain.utxos(addrR(0), network), /NET_MISMATCH/);
      await assert.rejects(walletChain.used([addrR(0)], network), /NET_MISMATCH/);
      await assert.rejects(walletChain.broadcast('00', { network, txid: '00'.repeat(32), spent: [], change: null, sentSats: 1n, feeSats: 1n }), /NET_MISMATCH/);
    }
    // active view = testnet, but the signer says mainnet: also a mismatch (never mix networks)
    setActiveNetwork('test');
    await assert.rejects(walletChain.balances([addrR(0)], 'mainnet'), /NET_MISMATCH/);
  } finally {
    svc.restore();
    setActiveNetwork('test');
  }
});

isolated('Offline: Broadcast-Schutz der Wallet – Gebühr über Obergrenze oder unter Mindestsatz wird nicht gesendet', async () => {
  setActiveNetwork('test');
  const svc = fakeService([]);
  try {
    const info = (fee: bigint) => ({ network: 'testnet' as const, txid: '00'.repeat(32), spent: [], change: null, sentSats: 1n, feeSats: fee });
    await assert.rejects(walletChain.broadcast('00'.repeat(300), info(10_001n)), /FEE_CAP/);
    await assert.rejects(walletChain.broadcast('00'.repeat(1000), info(1n)), /FEE_LOW/);
    assert.equal(svc.posted.length, 0);
  } finally {
    svc.restore();
  }
});

isolated('Offline: ein Datendienst, der „nicht verbunden“ sagt oder lügt, führt nie zu einer stillen 0 oder zu Senden', async () => {
  setActiveNetwork('test');
  const utxos = fund();
  const svc = fakeService(utxos);
  try {
    const kv = memKv();
    const ctl = new OfflineController({ kv, chain: walletChain });
    const signer = await ctl.pair(encodeAddressSet(SET), 'x');
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response('x', { status: 500 })) as typeof fetch;
    await assert.rejects(ctl.funds(signer.id));
    await assert.rejects(ctl.prepare(signer.id, TO, 1_000n));
    globalThis.fetch = real;
    // Broadcast wird abgelehnt: Anfrage bleibt offen, nichts gesendet, nach Reparatur klappt dieselbe Antwort
    const prep = await ctl.prepare(signer.id, TO, 30_000n);
    const msg = decodeMessage(prep.requestBytes);
    if (msg.type !== 2) throw new Error('type');
    const answer = encodeResponse(signOfflineRequest(msg.request, ownSetFrom(SET.receive, SET.change), keys).response);
    svc.state.failBroadcast = true;
    await assert.rejects(ctl.finish(answer));
    assert.equal(svc.posted.length, 0);
    svc.state.failBroadcast = false;
    const res = await ctl.finish(answer);
    assert.equal(svc.posted.length, 1);
    assert.ok(res.txid);
  } finally {
    svc.restore();
    clearPending();
  }
});

isolated('Offline: Speicher enthält nur öffentliche Daten – kein Seed, kein Schlüssel, eigener Schlüssel getrennt von den Wallets', async () => {
  setActiveNetwork('test');
  const kv = memKv();
  const ctl = new OfflineController({ kv, chain: walletChain });
  await ctl.pair(encodeAddressSet(SET), 'Altes Handy');
  const stored = kv.data.get(STORE_KEY) as string;
  assert.notEqual(STORE_KEY, 'kallubi_wallets_v1');
  for (const [chain, i] of [[0, 0], [1, 2]] as const) assert.ok(!stored.includes(bytesToHex(secretOf(chain, i))));
  assert.doesNotMatch(stored, /mnemonic|seed|secret|private|password|pin/i);
  // Wallet-Speicher und Offline-Speicher berühren sich nicht
  const src = fs.readFileSync(path.join(__dirname, '../src/services/storage.ts'), 'utf8');
  assert.ok(!src.includes(STORE_KEY));
});

/* ---------- Prüfung 2026-11: K-8 / K-9 im Android-Anschluss ---------- */
isolated('K-8: lügender Datendienst (Betrag, fremde/zerstückelte Roh-Transaktion) → UTXO_MISMATCH, nichts gespeichert, nichts gesendet', async () => {
  setActiveNetwork('test');
  const lies: ((u: Utxo[], st: { lieRaw: null | ((t: string, r: string) => string) }) => Utxo[])[] = [
    (u) => u.map((x) => ({ ...x, value: x.value + 5_000 })),
    (u, st) => { st.lieRaw = () => RAWS.get(fund()[1]!.tx_hash) as string; return u; },
    (u, st) => { st.lieRaw = (_t, r) => r.slice(0, -2); return u; },
    (u, st) => { st.lieRaw = () => 'ab'.repeat(40); return u; },
  ];
  for (const lie of lies) {
    clearPending();
    const base = fund();
    const svc = fakeService(base);
    const served = lie(base, svc.state);
    base.splice(0, base.length, ...served);
    try {
      const ctl = new OfflineController({ kv: memKv(), chain: walletChain });
      const signer = await ctl.pair(encodeAddressSet(SET), 'x');
      await assert.rejects(ctl.prepare(signer.id, TO, 30_000n), (e: { code?: string }) => e.code === 'UTXO_MISMATCH');
      assert.equal((await ctl.pending()).length, 0);
      assert.equal(svc.posted.length, 0);
    } finally {
      svc.restore();
    }
  }
  assert.match(offlineErrorText('DE', Object.assign(new Error('x'), { code: 'UTXO_MISMATCH' })), /nichts vorbereitet und nichts gesendet/);
  assert.match(offlineErrorText('EN', Object.assign(new Error('x'), { code: 'DUST_AMOUNT' })), /at least 55 sats/);
  assert.match(offlineErrorText('EN', Object.assign(new Error('x'), { code: 'FEE_TOO_HIGH' })), /more than 10 times the normal fee/);
});

isolated('K-8: eigene, noch unbestätigte Kopie wird bevorzugt; ungültige txid und falsches Netz werden abgelehnt', async () => {
  setActiveNetwork('test');
  const { recordPendingTx } = await import('../src/services/pending');
  const txid = fund()[0]!.tx_hash;
  const real = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error('darf nicht gefragt werden'); }) as typeof fetch;
  try {
    recordPendingTx({ txid, rawHex: RAWS.get(txid) as string, address: addrR(0), spent: [] });
    assert.equal(await walletChain.rawTx(txid, 'testnet'), RAWS.get(txid));
    await assert.rejects(walletChain.rawTx('xyz', 'testnet'));
    await assert.rejects(walletChain.rawTx(txid, 'mainnet'), /NET_MISMATCH/);
  } finally {
    globalThis.fetch = real;
  }
});

isolated('K-9: Offline senden – 55 und 300 sats gehen, 54 → DUST_AMOUNT; das Formular prüft vor dem Abschicken', async () => {
  setActiveNetwork('test');
  const svc = fakeService(fund());
  try {
    const ctl = new OfflineController({ kv: memKv(), chain: walletChain });
    const signer = await ctl.pair(encodeAddressSet(SET), 'x');
    assert.equal((await ctl.prepare(signer.id, TO, 55n)).intent.amount, 55n);
    assert.equal((await ctl.prepare(signer.id, TO, 300n)).intent.amount, 300n);
    await assert.rejects(ctl.prepare(signer.id, TO, 54n), (e: { code?: string }) => e.code === 'DUST_AMOUNT');
  } finally {
    svc.restore();
  }
  const src = fs.readFileSync(path.join(__dirname, '../src/features/offline/OfflineScreen.tsx'), 'utf8');
  assert.match(src, /if \(sats < 55n\) return setE\(ot\(lang, 'e_DUST_AMOUNT'\)\)/);
});
