/**
 * r22 – Angleichung Wiederherstellung Android = Desktop (Freigabe Kallubi 29.11. 11:00) + Prio-Prüfung „Alles senden nach Wiederherstellen“ (11:01).
 * Nur Wegwerf-Seeds zur Laufzeit. Kein Netz (Kettendaten gefälscht), Senden endet immer im Test-Fehler – es wird NICHTS gesendet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LockingScript, P2PKH, Transaction } from '@bsv/sdk';
import { createMnemonic, deriveAddress } from '../src/services/wallet';
import { cleanSeedText, detectInput, isElectrumSeed, planImport, scanAll } from '../src/services/restore';
import * as pass from '../src/services/passphrase';
import * as rl from '../src/services/rateLimit';
import { encryptSeed } from '../src/services/crypto';
import { parseImportFile } from '../src/services/importFile';
import { setActiveNetwork } from '../src/services/network';
import { setChangeBackend } from '../src/services/changeStore';
import { getDeriver } from '../src/services/hdChange';
import * as chain from '../src/services/chain';
import * as funds from '../src/services/walletFunds';
import * as send from '../src/services/send';
import { maxForSend } from '../src/services/feePlan';
import { desktopFile } from './_desktop';

const req = (f: string) => { const p = desktopFile(f, true); return p ? require(p) : null; };
const DSC = req('wallet-seedcheck.cjs');
const DPASS = req('wallet-passphrase.cjs');
const DRL = req('wallet-ratelimit.cjs');
const DSWEEP = req('wallet-sweep.cjs');
const DPATHS = req('wallet-paths.cjs');
const DCHAIN = req('wallet-chain.cjs');
const DDERIVE = req('wallet-derive.cjs');
const DCORE = req('wallet-core.cjs');
/** Desktop-Speicher frisch mit eigenem HOME laden (nicht im Modul-Cache lassen: andere Testdateien laufen im selben Prozess). */
function withDesktopStore<T>(fn: (store: any, home: string) => T): T | null {
  const f = desktopFile('wallet-store.cjs', true);
  if (!f) return null;
  const old = { h: process.env.HOME, u: process.env.USERPROFILE };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kallubi-r22-'));
  process.env.HOME = home; process.env.USERPROFILE = home;
  delete require.cache[require.resolve(f)];
  try { return fn(require(f), home); } finally {
    delete require.cache[require.resolve(f)];
    process.env.HOME = old.h; process.env.USERPROFILE = old.u;
  }
}
const WL: string[] = DSC ? require(path.join(path.dirname(desktopFile('wallet-seedcheck.cjs', true) as string), 'node_modules', 'bip39')).wordlists.english : [];

test('r22 Vorschlag 1: Passphrase-Regel Android = Desktop (neu: kein Leerzeichen am Rand; Wiederherstellen: genau + gekürzt)', (t) => {
  const cases = ['', 'geheim', ' geheim', 'geheim ', '\tx', 'x\u00a0', ' ', 'ge heim', '🔑 ', 'Straße'];
  for (const c of cases) {
    assert.equal(pass.hasEdgeSpace(c), c !== c.trim());
    if (c !== c.trim()) assert.throws(() => pass.assertNewPassphrase(c), /PASSPHRASE_EDGE_SPACE/); else assert.equal(pass.assertNewPassphrase(c), c);
  }
  assert.deepEqual(pass.passphraseVariants(' a '), [' a ', 'a']);
  for (const v of [[0, 0], [0, 4], [3, 9], [1, 0]]) assert.equal(pass.pickVariant(v), v[0] ? 0 : (v[1] ? 1 : 0));
  if (!DPASS) { t.diagnostic('Desktop-Quelle fehlt – nur Android geprüft'); return; }
  for (const c of cases) {
    assert.equal(pass.hasEdgeSpace(c), DPASS.hasEdgeSpace(c));
    assert.deepEqual(pass.passphraseVariants(c), DPASS.passphraseVariants(c));
  }
  for (const v of [[0, 0], [0, 4], [3, 9], [1, 0], [0]]) assert.equal(pass.pickVariant(v), DPASS.pickVariant(v));
});

test('r22 Vorschlag 6: Passwortlänge in Zeichen (Emoji = 1), nicht in UTF-16-Einheiten', () => {
  assert.equal(pass.pwLength('abcdefgh'), 8);
  assert.equal(pass.pwLength('🔑🔑🔑🔑🔑🔑🔑'), 7);
  assert.equal('🔑🔑🔑🔑🔑🔑🔑'.length, 14);
});

test('r22 Vorschlag 5 + 8: Seed-Text-Bereinigung und Electrum-Erkennung Android = Desktop', (t) => {
  if (!DSC) { t.skip('Desktop-Quelle fehlt'); return; }
  const m = createMnemonic(12); const w = m.split(' ');
  const inputs = [m, w.map((x, i) => (i + 1) + '. ' + x).join('\n'), w.map((x, i) => (i + 1) + ') ' + x).join(' '), w.join(', '), w.join(' – '), w.map((x) => '• ' + x).join('\n'), w.map((x, i) => (i + 1) + ': ' + x).join('; '), '1.' + w.join(' 2.'), w.join('*')];
  for (const s of inputs) {
    assert.equal(cleanSeedText(s), DSC.cleanSeedText(s), JSON.stringify(s.slice(0, 20)));
    assert.equal(detectInput(s).kind, 'seed');
    assert.equal(DSC.checkSeed(s).code, 'ok');
  }
  let el = 0;
  for (let i = 0; i < 4000; i++) {
    const n = i % 2 ? 12 : 13;
    const s = Array.from({ length: n }, () => WL[crypto.randomInt(2048)]).join(' ');
    const a = isElectrumSeed(s); const d = DSC.isElectrumSeed(s);
    assert.equal(a, d, 'Electrum-Regel ungleich');
    const code = DSC.checkSeed(s).code;
    assert.equal(detectInput(s).kind === 'electrum', code === 'electrum', 'Erkennung ungleich: ' + code);
    if (a) el++;
  }
  assert.ok(el > 0, 'keine Electrum-Fälle erzeugt');
});

test('r22 Vorschlag 6: Server-Limit (429) – gleiche Wartezeiten, Wiederholung, RATE_LIMITED (Android = Desktop)', async () => {
  assert.deepEqual([...rl.RATE_WAITS_MS], [5000, 15000, 30000]);
  if (DRL) assert.deepEqual([...rl.RATE_WAITS_MS], DRL.RATE_WAITS_MS);
  let n = 0;
  assert.equal(await rl.withRateRetry(async () => { if (n++ < 2) throw new Error('HTTP 429'); return 7; }, [1, 1, 1]), 7);
  let k = 0;
  await assert.rejects(rl.withRateRetry(async () => { k++; throw new Error('HTTP 500'); }, [1, 1]), /HTTP 500/);
  assert.equal(k, 1);
  await assert.rejects(rl.withRateRetry(async () => { throw new Error('HTTP 429'); }, [1]), (e: any) => e.code === 'RATE_LIMITED' || /RATE_LIMITED/.test(e.message));
});

test('r22 Vorschlag 4: gemerkte Pfade reisen in der Sicherung mit (Desktop → Android und Android → Desktop); falsches Netz → IMPORT_NETWORK', (t) => {
  if (!desktopFile('wallet-store.cjs', true)) { t.skip('Desktop-Quelle fehlt'); return; }
  withDesktopStore((DSTORE, HOME) => {
  setActiveNetwork('main');
  const PW = 'r22-test-passwort-123';
  const m = createMnemonic(12);
  const kp = ["m/44'/0'/0'/1/3", "m/0'/0/1", 'm/0/4', "m/44'/236'/2'/0/0"];
  const w = DSTORE.saveNewWallet('R22', PW, m, '', 'main', 'bip44', "m/44'/0'/0'/0/0");
  const enc = JSON.parse(fs.readFileSync(path.join(HOME, '.kallubi-bsv-wallet', 'wallets', 'main', w.id + '.enc.json'), 'utf8'));
  const file = JSON.stringify({ type: 'kallubi-wallet-export', network: 'main', name: 'R22', address: w.address, knownPaths: [...kp, 'wif', '../x'], ...enc });
  const r = parseImportFile(file, PW, []);
  assert.deepEqual(r.wallets[0].knownPaths, kp);
  assert.throws(() => parseImportFile(JSON.stringify({ type: 'kallubi-wallet-export', network: 'test', name: 'R22', address: w.address, ...enc }), PW, []), /IMPORT_NETWORK/);
  // Android → Desktop
  const m2 = createMnemonic(12);
  const entry = { id: 'a1', name: 'A', address: deriveAddress(m2, "m/44'/0'/0'/0/0", '', 'main'), path: "m/44'/0'/0'/0/0", encryptedMnemonic: encryptSeed(JSON.stringify({ mnemonic: m2, passphrase: '' }), PW), createdAt: 1, network: 'main', knownPaths: kp };
  const imp = DSTORE.importAndroidBackup([entry], PW, '', 'main');
  assert.deepEqual(imp.imported[0].knownPaths, kp);
  const testEntry = { ...entry, network: 'test' };
  assert.throws(() => parseImportFile(JSON.stringify([testEntry]), PW, []), /IMPORT_NETWORK/);
  });
});

/** Kettendaten für einen Seed: Geld auf vielen Pfaden (verschiedene Werte → eindeutige Reihenfolge). */
function fakeChain(m: string, PATHS: Record<string, number>) {
  const d = getDeriver(m, '', 'main');
  const addrOf = (p: string) => (p === 'kallubi' ? deriveAddress(m, 'kallubi', '', 'main') : d.address(p));
  const FUND = new Map<string, number>(); const SRC = new Map<string, string>(); const UTXO = new Map<string, chain.Utxo[]>();
  Object.entries(PATHS).forEach(([p, v], i) => {
    const a = addrOf(p); FUND.set(a, v);
    const tx = new Transaction();
    tx.addInput({ sourceTXID: crypto.randomBytes(32).toString('hex'), sourceOutputIndex: i, unlockingScript: LockingScript.fromHex('51'), sequence: 0xffffffff });
    tx.addOutput({ satoshis: v, lockingScript: new P2PKH().lock(a) });
    const id = tx.id('hex') as string; SRC.set(id, tx.toHex()); UTXO.set(a, [{ tx_hash: id, tx_pos: 0, value: v, height: 880000 } as chain.Utxo]);
  });
  return { addrOf, FUND, SRC, UTXO, total: Object.values(PATHS).reduce((s, v) => s + v, 0) };
}

test('r22 Vorschlag 2 + 3: gleicher Seed, gleiche Kette → Android und Desktop finden DIESELBEN Pfade und wählen dieselbe Haupt-Adresse', async (t) => {
  if (!DSWEEP || !DCHAIN || !DPATHS) { t.skip('Desktop-Quelle fehlt'); return; }
  const SETS: Record<string, number>[] = [
    { "m/44'/236'/0'/0/2": 4800, "m/44'/0'/0'/1/3": 3700, "m/0'/0/1": 6100, 'm/0/4': 7200, "m/44'/0'/2'/0/1": 830, "m/44'/236'/2'/1/0": 50 },
    { "m/44'/0'/0'/0/150": 999, "m/0'/236'/0'/0/1": 12000, "m/44'/236'/0'/2/0": 1, "m/44'/145'/0'/1/0": 2222, kallubi: 333 },
  ];
  const o = { u: DCHAIN.addressesUsed, b: DCHAIN.balances };
  try {
    for (const P of SETS) {
      const m = createMnemonic(12);
      const fc = fakeChain(m, P);
      const isUsed = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.has(x) ? 1 : 0]));
      const getBalances = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.get(x) ?? 0]));
      DCHAIN.addressesUsed = isUsed; DCHAIN.balances = getBalances;
      const a = await scanAll({ mnemonic: m, net: 'main', isUsed, getBalances, rateWaits: [1] });
      const plan = planImport(a.hits, 'main', m, '');
      const dres = await DSWEEP.scanAllTemplates({ mnemonic: m, passphrase: '', network: 'main' });
      const dPaths: string[] = []; dres.templates.forEach((x: any) => x.hits.forEach((h: any) => dPaths.push(h.path)));
      assert.deepEqual([...new Set(a.hits.map((h) => h.path))].sort(), [...new Set(dPaths)].sort(), 'gefundene Pfade ungleich');
      assert.deepEqual([...new Set(dPaths)].sort(), Object.keys(P).sort());
      assert.equal(plan.paths[0].path, DPATHS.receivePath(DPATHS.byId(dres.best)), 'Haupt-Adresse ungleich');
      assert.equal(plan.paths.length, 1, 'EINE Wallet');
      assert.equal(plan.totalSats, fc.total);
      assert.deepEqual([plan.paths[0].path, ...plan.knownPaths].filter((p) => p in P).sort(), Object.keys(P).sort(), 'alle Fund-Pfade gemerkt');
    }
  } finally { DCHAIN.addressesUsed = o.u; DCHAIN.balances = o.b; }
});

/* ------------------------------------------------------------------------------------------------ */
/* Prio-Prüfung Kallubi 11:01: nach dem Wiederherstellen nimmt „Alles senden“ ALLE Münzen aller Pfade     */
/* ------------------------------------------------------------------------------------------------ */
test('r22 PRIO: wiederhergestellte Wallet – Saldo = alle Münzen (Empfang, Wechselgeld, mehrere Konten/Arten), „Alles senden“ nimmt ALLE; Android = Desktop Byte für Byte', async (t) => {
  setActiveNetwork('main');
  const mem = new Map<string, string>();
  setChangeBackend({ get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: string) => { mem.set(k, v); } });
  const m = createMnemonic(12);
  const P: Record<string, number> = { "m/44'/0'/0'/0/0": 1500, "m/44'/0'/0'/0/7": 2600, "m/44'/0'/0'/1/0": 3700, "m/44'/0'/0'/1/2": 3900, "m/44'/236'/0'/0/2": 4800, "m/44'/236'/0'/1/0": 5900, "m/0'/0/1": 6100, 'm/0/4': 7200, "m/44'/0'/2'/0/1": 830, kallubi: 940 };
  const fc = fakeChain(m, P);
  // Wiederherstellen wie restore.tsx: Scan → EIN Plan (Haupt-Pfad + gemerkte Pfade)
  const isUsed = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.has(x) ? 1 : 0]));
  const getBalances = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.get(x) ?? 0]));
  const a = await scanAll({ mnemonic: m, net: 'main', isUsed, getBalances, rateWaits: [1] });
  const plan = planImport(a.hits, 'main', m, '');
  assert.equal(plan.paths.length, 1);
  const primary = plan.paths[0];
  const extraPaths = plan.knownPaths;
  const orig = { u: (chain as any).fetchAddressUtxos, ur: (chain as any).fetchAddressUtxosRaw, urb: (chain as any).fetchAddressUtxosRawBulk, bb: (chain as any).fetchBalancesBulk, au: (chain as any).fetchAddressesUsed, bulk: (chain as any).fetchRawTxHexBulk, bc: (chain as any).broadcastTx, draw: DCHAIN ? DCHAIN.rawTx : null };
  try {
    (chain as any).fetchAddressUtxos = async (x: string) => (fc.UTXO.get(x) ?? []).map((u) => ({ ...u }));
    (chain as any).fetchAddressUtxosRaw = async (x: string) => (fc.UTXO.get(x) ?? []).map((u) => ({ ...u }));
    (chain as any).fetchAddressUtxosRawBulk = async (xs: string[]) => new Map(xs.map((x) => [x, (fc.UTXO.get(x) ?? []).map((u) => ({ ...u }))]));
    (chain as any).fetchBalancesBulk = async (xs: string[]) => new Map(xs.map((x) => [x, fc.FUND.get(x) ?? 0]));
    (chain as any).fetchAddressesUsed = async (xs: string[]) => new Map(xs.map((x) => [x, fc.FUND.has(x) ? 1 : 0]));
    (chain as any).fetchRawTxHexBulk = async (ids: string[]) => new Map(ids.map((x) => [x.toLowerCase(), fc.SRC.get(x) as string]));
    let aRaw: string | null = null; let sent = 0;
    (chain as any).broadcastTx = async (raw: string) => { aRaw = raw; sent++; throw Object.assign(new Error('HTTP 400 test – nicht senden'), { code: 'TEST_NO_SEND' }); };
    funds.clearFundsSession();
    const ctx = { mnemonic: m, passphrase: '', path: primary.path, address: primary.address, net: 'main', extraPaths } as any;
    // Saldo
    const f = await funds.collectFunds(ctx, { discover: true, strict: true });
    assert.equal(f.sats, fc.total, 'Saldo = Summe aller Münzen');
    assert.equal(f.coins.length, Object.keys(P).length, 'jede Münze dabei');
    // Höchstbetrag: Max + Gebühr = Saldo
    const max = await maxForSend(ctx, 0, 1, 'auto' as any);
    const RCPT = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
    // Alles senden (Broadcast wirft → nichts gesendet)
    try { await send.sendBsv({ ticket: send.newSendTicket(), mnemonic: m, passphrase: '', path: primary.path, fromAddress: primary.address, extraPaths, toAddress: RCPT, amountBsv: max / 1e8, recipients: [{ address: RCPT, sats: max }], feeRate: 'auto' } as any); } catch (e: any) { assert.equal(e.code ?? (/nicht senden/.test(e.message) ? 'TEST_NO_SEND' : e.message), 'TEST_NO_SEND'); }
    assert.ok(aRaw, 'Android hat die TX gebaut');
    assert.equal(sent, 1);
    const tx = Transaction.fromHex(aRaw as unknown as string);
    assert.equal(tx.inputs.length, Object.keys(P).length, 'alle Münzen als Eingang');
    assert.equal(tx.outputs.length, 1, 'kein Wechselgeld');
    const fee = fc.total - (tx.outputs[0].satoshis as number);
    assert.equal(tx.outputs[0].satoshis, max);
    assert.ok(fee > 0 && fee < 1000, 'Gebühr ' + fee);
    // Desktop: gleiche Münzen (Quellen je Adresse mit eigenem Schlüssel), gleicher Betrag → Byte für Byte gleich
    if (!DCORE || !DDERIVE) { t.diagnostic('Desktop-Quelle fehlt – Parität übersprungen'); return; }
    DCHAIN.rawTx = async (x: string) => fc.SRC.get(x) as string;
    const sources = Object.keys(P).map((p) => { const k = p === 'kallubi' ? DDERIVE.deriveKallubi(m, '', 'main') : DDERIVE.deriveBip32(m, '', p, 'main'); return { priv: k.priv, address: k.address, utxos: (fc.UTXO.get(k.address) ?? []).map((u) => ({ ...u })) }; });
    const dk = DDERIVE.deriveBip32(m, '', primary.path, 'main');
    const dvals: number[] = []; sources.forEach((s) => s.utxos.forEach((u: any) => dvals.push(u.value)));
    const dmx = DCORE.maxSendable(dvals, 'auto', 0);
    // r24: gleiche Höchstbetrag-Rechnung (vorher bis 2 sats Unterschied wegen der 8-Byte-Reserve am Desktop)
    assert.equal(max, dmx.sats, 'r24: Höchstbetrag Desktop = Android (0 sats Unterschied)');
    assert.equal(dmx.sats + dmx.fee, fc.total, 'Desktop: Max + Gebühr = Saldo');
    assert.equal(dmx.inputs, Object.keys(P).length);
    const prep = await DCORE.prepareSend({ priv: dk.priv, fromAddr: dk.address, network: 'main', recipients: [{ address: RCPT, satoshis: max }], feeRate: 'auto', sources });
    assert.equal(prep.raw, aRaw, 'TX Android ≠ Desktop');
  } finally {
    (chain as any).fetchAddressUtxos = orig.u; (chain as any).fetchAddressUtxosRaw = orig.ur; (chain as any).fetchAddressUtxosRawBulk = orig.urb; (chain as any).fetchBalancesBulk = orig.bb; (chain as any).fetchAddressesUsed = orig.au; (chain as any).fetchRawTxHexBulk = orig.bulk; (chain as any).broadcastTx = orig.bc;
    if (DCHAIN) DCHAIN.rawTx = orig.draw;
  }
});
