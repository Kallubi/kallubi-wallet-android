/**
 * r24 (Kallubi 12:32: „bitte alles machen damit es sicher und gleich ist“):
 *  (1) „Alles senden“ lässt 1-sat-Münzen (Ordinals) und andere Kleinstmünzen liegen – wie Desktop,
 *  (2) Konto-Suche bei jedem Laden wie Desktop (gemerkte Pfade bleiben zusätzlich, nie ein Fund verloren),
 *  (3) Höchstbetrag Android = Desktop auf denselben Münzen (0 sats Unterschied).
 * Nur Wegwerf-Seeds zur Laufzeit. Kein Netz (Kettendaten gefälscht), Senden endet immer im Test-Fehler – es wird NICHTS gesendet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LockingScript, P2PKH, Transaction } from '@bsv/sdk';
import { createMnemonic } from '../src/services/wallet';
import { HdDeriver } from '../src/services/restore';
import { maxSendPlan, normalizeRate } from '../src/services/fee';
import { MAX_FEE_RATE, MIN_FEE_RATE, TX_INPUT_BYTES } from '../src/config/wallet';
import { setActiveNetwork } from '../src/services/network';
import { setChangeBackend } from '../src/services/changeStore';
import * as chain from '../src/services/chain';
import * as funds from '../src/services/walletFunds';
import * as send from '../src/services/send';
import { maxForSend } from '../src/services/feePlan';
import { desktopFile } from './_desktop';

const req = (f: string) => { const p = desktopFile(f, true); return p ? require(p) : null; };
const DCORE = req('wallet-core.cjs');
const DCHAIN = req('wallet-chain.cjs');
const DDERIVE = req('wallet-derive.cjs');
const ri = (n: number) => crypto.randomInt(n);
const RCPT = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';

test('r24 (3) Höchstbetrag: Android = Desktop auf 6.000 gleichen Münz-Sets (sats, Gebühr, Eingänge, Teil-Max) – 0 sats Unterschied', (t) => {
  if (!DCORE) { t.skip('Desktop-Quelle fehlt'); return; }
  const rates: (string | number)[] = ['auto', 'low', 'normal', 'high'];
  let partials = 0; let dustSkipped = 0;
  for (let c = 0; c < 6000; c++) {
    const n = c % 10 === 0 ? 100 + ri(400) : ri(12);
    const vals = Array.from({ length: n }, () => {
      const k = ri(10);
      return k === 0 ? 1 : k === 1 ? 1 + ri(40) : k === 2 ? 50 + ri(500) : 500 + ri(2_000_000);
    });
    const rate = c % 3 === 0 ? MIN_FEE_RATE + ri(MAX_FEE_RATE - MIN_FEE_RATE + 1) : rates[c % 4];
    const reserved = c % 5 === 0 ? ri(5000) : 0;
    const a = maxSendPlan(vals, reserved, 1, rate);
    const d = DCORE.maxSendable(vals, rate, reserved);
    assert.deepEqual({ sats: a.sats, fee: a.fee, inputs: a.inputs, partial: a.partial }, { sats: d.sats, fee: d.fee, inputs: d.inputs, partial: !!d.partial }, 'Fall ' + c + ' Satz ' + rate);
    if (a.partial) partials++;
    const marginal = Math.ceil((TX_INPUT_BYTES * normalizeRate(rate)) / 1000) + 2;
    if (vals.some((v) => v <= marginal)) dustSkipped++;
  }
  t.diagnostic(`Teil-Max-Fälle: ${partials}, Fälle mit Kleinstmünzen: ${dustSkipped}`);
  assert.ok(partials > 10 && dustSkipped > 1000);
});

function fakeCoins(d: HdDeriver, spec: [string, number[]][]) {
  const SRC = new Map<string, string>(); const UTXO = new Map<string, chain.Utxo[]>(); const FUND = new Map<string, number>();
  for (const [p, vals] of spec) {
    const a = d.address(p);
    const tx = new Transaction();
    tx.addInput({ sourceTXID: crypto.randomBytes(32).toString('hex'), sourceOutputIndex: 0, unlockingScript: LockingScript.fromHex('51'), sequence: 0xffffffff });
    vals.forEach((v) => tx.addOutput({ satoshis: v, lockingScript: new P2PKH().lock(a) }));
    const id = tx.id('hex') as string; SRC.set(id, tx.toHex());
    UTXO.set(a, vals.map((v, i) => ({ tx_hash: id, tx_pos: i, value: v, height: 880000 } as chain.Utxo)));
    FUND.set(a, vals.reduce((x, y) => x + y, 0));
  }
  return { SRC, UTXO, FUND };
}
function mockAndroid(fc: ReturnType<typeof fakeCoins>, onRaw: (raw: string) => void) {
  const c = chain as any;
  const orig = { u: c.fetchAddressUtxos, ur: c.fetchAddressUtxosRaw, urb: c.fetchAddressUtxosRawBulk, bb: c.fetchBalancesBulk, au: c.fetchAddressesUsed, bulk: c.fetchRawTxHexBulk, bc: c.broadcastTx };
  c.fetchAddressUtxos = async (x: string) => (fc.UTXO.get(x) ?? []).map((u) => ({ ...u }));
  c.fetchAddressUtxosRaw = c.fetchAddressUtxos;
  c.fetchAddressUtxosRawBulk = async (xs: string[]) => new Map(xs.map((x) => [x, (fc.UTXO.get(x) ?? []).map((u) => ({ ...u }))]));
  c.fetchBalancesBulk = async (xs: string[]) => new Map(xs.map((x) => [x, fc.FUND.get(x) ?? 0]));
  c.fetchAddressesUsed = async (xs: string[]) => new Map(xs.map((x) => [x, fc.FUND.has(x) ? 1 : 0]));
  c.fetchRawTxHexBulk = async (ids: string[]) => new Map(ids.map((x) => [x.toLowerCase(), fc.SRC.get(x) as string]));
  c.broadcastTx = async (raw: string) => { onRaw(raw); throw Object.assign(new Error('HTTP 400 test – nicht senden'), { code: 'TEST_NO_SEND' }); };
  return () => Object.assign(c, { fetchAddressUtxos: orig.u, fetchAddressUtxosRaw: orig.ur, fetchAddressUtxosRawBulk: orig.urb, fetchBalancesBulk: orig.bb, fetchAddressesUsed: orig.au, fetchRawTxHexBulk: orig.bulk, broadcastTx: orig.bc });
}

test('r24 (1) „Alles senden“ lässt 1-sat-Ordinals und Kleinstmünzen liegen; TX Byte für Byte = Desktop', async (t) => {
  setActiveNetwork('main');
  const mem = new Map<string, string>();
  setChangeBackend({ get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: string) => { mem.set(k, v); } });
  const m = createMnemonic(12);
  const d = new HdDeriver(m, '', 'main');
  // Empfang: 5000 + 1-sat-Inscription + 15 sats; Wechselgeld: 3000 + 1; Ordinals-Kette (m/44'/236'/0'/2/0): 1 + 1
  const spec: [string, number[]][] = [["m/44'/0'/0'/0/0", [5000, 1, 15]], ["m/44'/0'/0'/1/0", [3000, 1]], ["m/44'/236'/0'/2/0", [1, 1]]];
  const fc = fakeCoins(d, spec);
  let aRaw: string | null = null;
  const undo = mockAndroid(fc, (r) => { aRaw = r; });
  try {
    funds.clearFundsSession();
    const ctx = { mnemonic: m, passphrase: '', path: "m/44'/0'/0'/0/0", address: d.address("m/44'/0'/0'/0/0"), net: 'main', extraPaths: ["m/44'/236'/0'/2/0"] } as any;
    const f = await funds.collectFunds(ctx, { discover: true, strict: true });
    assert.equal(f.sats, 8019, 'Saldo zeigt alles (auch Kleinstmünzen)');
    const max = await maxForSend(ctx, 0, 1, 'auto' as any);
    try { await send.sendBsv({ ticket: send.newSendTicket(), mnemonic: m, passphrase: '', path: ctx.path, fromAddress: ctx.address, extraPaths: ctx.extraPaths, toAddress: RCPT, amountBsv: max / 1e8, recipients: [{ address: RCPT, sats: max }], feeRate: 'auto' } as any); } catch (e: any) { assert.equal(e.code ?? e.message, 'TEST_NO_SEND'); }
    assert.ok(aRaw);
    const tx = Transaction.fromHex(aRaw as unknown as string);
    assert.equal(tx.inputs.length, 2, 'nur die zwei echten Münzen (5000 + 3000)');
    assert.equal(tx.outputs.length, 1, 'kein Wechselgeld');
    const spent = new Set(tx.inputs.map((i) => (i.sourceTXID as string) + ':' + i.sourceOutputIndex));
    for (const us of fc.UTXO.values()) for (const u of us) if (u.value <= 15) assert.ok(!spent.has(u.tx_hash + ':' + u.tx_pos), 'Kleinstmünze ' + u.value + ' bleibt liegen');
    if (!DCORE || !DDERIVE || !DCHAIN) { t.diagnostic('Desktop-Quelle fehlt – Parität übersprungen'); return; }
    const dvals: number[] = []; for (const us of fc.UTXO.values()) for (const u of us) dvals.push(u.value);
    const dmx = DCORE.maxSendable(dvals, 'auto', 0);
    assert.equal(max, dmx.sats);
    assert.equal(dmx.inputs, 2);
    const odraw = DCHAIN.rawTx; DCHAIN.rawTx = async (x: string) => fc.SRC.get(x) as string;
    try {
      const sources = spec.map(([p]) => { const k = DDERIVE.deriveBip32(m, '', p, 'main'); return { priv: k.priv, address: k.address, utxos: (fc.UTXO.get(k.address) ?? []).map((u) => ({ ...u })) }; });
      const dk = DDERIVE.deriveBip32(m, '', ctx.path, 'main');
      const prep = await DCORE.prepareSend({ priv: dk.priv, fromAddr: dk.address, network: 'main', recipients: [{ address: RCPT, satoshis: max }], feeRate: 'auto', sources });
      assert.equal(prep.raw, aRaw, 'TX Android ≠ Desktop');
    } finally { DCHAIN.rawTx = odraw; }
  } finally { undo(); funds.clearFundsSession(); }
});

test('r24 (2) Konto-Suche beim Laden wie Desktop: neue Münzen auf weiteren Adressen werden gefunden, gemerkte Pfade bleiben', async (t) => {
  setActiveNetwork('main');
  const mem = new Map<string, string>();
  setChangeBackend({ get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: string) => { mem.set(k, v); } });
  const m = createMnemonic(12);
  const d = new HdDeriver(m, '', 'main');
  // gemerkt (Wiederherstellen): m/44'/236'/0'/0/150 (weit hinter jeder Lücke). Später neu bekommen, aber NICHT gemerkt:
  // m/44'/0'/0'/0/15 und /0/33 (Kette mit Lücke < 20), Wechselgeld m/44'/0'/0'/1/10, coin 236 /0/5.
  const spec: [string, number[]][] = [["m/44'/0'/0'/0/0", [1000]], ["m/44'/236'/0'/0/150", [2000]], ["m/44'/0'/0'/0/15", [3000]], ["m/44'/0'/0'/0/33", [4000]], ["m/44'/0'/0'/1/10", [5000]], ["m/44'/236'/0'/0/5", [6000]]];
  const fc = fakeCoins(d, spec);
  const undo = mockAndroid(fc, () => {});
  const ctx = { mnemonic: m, passphrase: '', path: "m/44'/0'/0'/0/0", address: d.address("m/44'/0'/0'/0/0"), net: 'main', extraPaths: ["m/44'/236'/0'/0/150"] } as any;
  let aPaths: string[] = [];
  try {
    funds.clearFundsSession();
    const f = await funds.collectFunds(ctx);
    assert.equal(f.sats, 21000, 'alle Münzen, auch die nicht gemerkten');
    aPaths = f.sources.map((s) => s.path).sort();
    assert.deepEqual(aPaths, spec.map(([p]) => p).sort());
    assert.deepEqual([...f.found].sort(), ["m/44'/0'/0'/0/15", "m/44'/0'/0'/0/33", "m/44'/0'/0'/1/10", "m/44'/236'/0'/0/5"].sort(), 'neu gefundene Pfade werden zum Merken gemeldet');
    // ohne gemerkten Pfad: der weit entfernte Fund fehlt (gemerkte Pfade sind nötig und bleiben)
    funds.clearFundsSession();
    const g = await funds.collectFunds({ ...ctx, extraPaths: [] });
    assert.equal(g.sats, 21000 - 2000 - 6000, 'coin-236-Konto wird nur über gemerkte Pfade bekannt (wie Desktop)');
    // Verlauf kennt alle Adressen
    funds.clearFundsSession();
    const own = await funds.ownAddresses(ctx);
    for (const [p] of spec) assert.ok(own.includes(d.address(p)), 'Verlauf: ' + p);
  } finally { undo(); funds.clearFundsSession(); }
  // Desktop: gleiche Kette, gleiche gemerkte Zeile → dieselben Adressen mit Guthaben
  const sf = desktopFile('wallet-sweep.cjs', true);
  if (!sf || !DCHAIN || !DDERIVE) { t.diagnostic('Desktop-Quelle fehlt – Parität übersprungen'); return; }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kallubi-r24-'));
  const oldHome = process.env.HOME;
  const o = { u: DCHAIN.addressesUsed, b: DCHAIN.balances, r: DCHAIN.utxosRaw };
  const cached = require.cache[require.resolve(sf)];
  try {
    process.env.HOME = home;
    delete require.cache[require.resolve(sf)];
    const DS = require(sf);
    DCHAIN.addressesUsed = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.has(x) ? 1 : 0]));
    DCHAIN.balances = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.get(x) ?? 0]));
    DCHAIN.utxosRaw = async (a: string) => (fc.UTXO.get(a) ?? []).map((u) => ({ ...u }));
    const k = DDERIVE.deriveBip32(m, '', ctx.path, 'main');
    const session = { id: 'r24test' + ri(1e9), mnemonic: m, passphrase: '', network: 'main', derivationMode: 'bip44', derivationPath: ctx.path, address: k.address, priv: k.priv, hd: { addresses: [{ path: "m/44'/236'/0'/0/150", address: d.address("m/44'/236'/0'/0/150") }] } };
    const df = await DS.fundsForSession(session, {});
    assert.equal(df.complete, true, (df.errors || []).join(';'));
    assert.equal(df.sats, 21000);
    assert.deepEqual(df.sources.map((s: any) => s.path).sort(), aPaths);
  } finally {
    DCHAIN.addressesUsed = o.u; DCHAIN.balances = o.b; DCHAIN.utxosRaw = o.r;
    if (cached) require.cache[require.resolve(sf)] = cached; else delete require.cache[require.resolve(sf)];
    process.env.HOME = oldHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('r24 (1b) normales Senden: nie eine 1-sat-Münze für Betrag oder Gebühr; nur mit ihr reichte es → klare Meldung; = Desktop', async (t) => {
  const { planCoins } = await import('../src/services/fee');
  const DFEE = req('wallet-fee.cjs');
  assert.throws(() => planCoins([1000, 1, 1], 951, 1, 'auto'), (e: any) => e.code === 'INSUFFICIENT_SPENDABLE');
  assert.deepEqual(planCoins([1000, 1, 1], 950, 1, 'auto'), { count: 1, sum: 1000, fee: 50, change: 0 });
  assert.throws(() => planCoins([1, 1, 1], 1, 1, 'auto'), (e: any) => e.code === 'INSUFFICIENT_SPENDABLE');
  if (DFEE) {
    for (let c = 0; c < 3000; c++) {
      const vals = Array.from({ length: 1 + ri(30) }, () => (ri(4) === 0 ? 1 : 2 + ri(20000))).sort((a, b) => b - a);
      const amt = 55 + ri(vals.reduce((a, b) => a + b, 0) + 100);
      const run = (f: () => unknown) => { try { return f(); } catch (e: any) { return e.code; } };
      assert.deepEqual(run(() => planCoins(vals, amt, 1 + (c % 2), 'auto')), run(() => DFEE.planCoins(vals, amt, 1 + (c % 2), 'auto')), 'Fall ' + c);
    }
  }
  setActiveNetwork('main');
  const mem = new Map<string, string>();
  setChangeBackend({ get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: string) => { mem.set(k, v); } });
  const m = createMnemonic(12);
  const d = new HdDeriver(m, '', 'main');
  const P = "m/44'/0'/0'/0/0";
  const fc = fakeCoins(d, [[P, [1000, 1, 1]]]);
  let aRaw: string | null = null; let sent = 0;
  const undo = mockAndroid(fc, (r) => { aRaw = r; sent++; });
  const base = { mnemonic: m, passphrase: '', path: P, fromAddress: d.address(P), toAddress: RCPT, feeRate: 'auto' } as any;
  try {
    for (const extra of [{}, { feeSats: 50 }]) {
      funds.clearFundsSession();
      await assert.rejects(send.sendBsv({ ticket: send.newSendTicket(), ...base, ...extra, amountBsv: 951 / 1e8, recipients: [{ address: RCPT, sats: 951 }] }), (e: any) => e.code === 'INSUFFICIENT_SPENDABLE', JSON.stringify(extra));
    }
    assert.equal(sent, 0, 'nichts gebaut/gesendet');
    funds.clearFundsSession();
    try { await send.sendBsv({ ticket: send.newSendTicket(), ...base, amountBsv: 900 / 1e8, recipients: [{ address: RCPT, sats: 900 }] }); } catch (e: any) { assert.equal(e.code ?? e.message, 'TEST_NO_SEND'); }
    const tx = Transaction.fromHex(aRaw as unknown as string);
    assert.equal(tx.inputs.length, 1);
    assert.equal(tx.inputs[0].sourceOutputIndex, 0, 'nur die 1000-sat-Münze');
    const { errText } = await import('../src/i18n/errors');
    assert.match(errText('EN', new Error('Nicht genug ausgebbares Guthaben – 1-sat-Münzen (Ordinals) werden nie ausgegeben')), /never spent/);
    if (!DCORE || !DDERIVE || !DCHAIN) { t.diagnostic('Desktop-Quelle fehlt'); return; }
    const odraw = DCHAIN.rawTx; DCHAIN.rawTx = async (x: string) => fc.SRC.get(x) as string;
    try {
      const k = DDERIVE.deriveBip32(m, '', P, 'main');
      const mk = (s: number) => DCORE.prepareSend({ priv: k.priv, fromAddr: k.address, network: 'main', recipients: [{ address: RCPT, satoshis: s }], feeRate: 'auto', sources: [{ priv: k.priv, address: k.address, utxos: (fc.UTXO.get(k.address) ?? []).map((u) => ({ ...u })) }] });
      await assert.rejects(mk(951), (e: any) => e.code === 'INSUFFICIENT_SPENDABLE');
      assert.equal((await mk(900)).raw, aRaw, 'TX Android ≠ Desktop');
    } finally { DCHAIN.rawTx = odraw; }
  } finally { undo(); funds.clearFundsSession(); }
});
