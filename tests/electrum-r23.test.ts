/**
 * r23 (Freigabe Kallubi 29.11. 12:48): ElectrumSV-„Standard“-Seeds, Bitcoin.com = BIP44, Centbee-Tiefensuche 3500 – Android = Desktop.
 * Prüfvektoren: NUR die öffentlichen Electrum-Testvektoren (spesmilo/electrum 4.0.3, tests/test_wallet_vertical.py
 * test_electrum_seed_standard und tests/test_mnemonic.py SEED_TEST_CASES english / english_with_passphrase) und Wegwerf-Seeds.
 * Kein Netz (Kettendaten gefälscht), Senden endet immer im Test-Fehler – es wird NICHTS gesendet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { HD, LockingScript, P2PKH, Transaction } from '@bsv/sdk';
import { createMnemonic, deriveAddress, isValidSecret, seedBytes, validateMnemonic } from '../src/services/wallet';
import * as el from '../src/services/electrum';
import { CENTBEE_DEEP_GAP, FAMILIES, HdDeriver, detectInput, planImport, scanAll, seedTypeOf } from '../src/services/restore';
import { encryptSeed, isValidSecretPlaintext } from '../src/services/crypto';
import { setActiveNetwork } from '../src/services/network';
import { setChangeBackend } from '../src/services/changeStore';
import * as chain from '../src/services/chain';
import * as funds from '../src/services/walletFunds';
import * as send from '../src/services/send';
import { maxForSend } from '../src/services/feePlan';
import { desktopFile } from './_desktop';

const req = (f: string) => { const p = desktopFile(f, true); return p ? require(p) : null; };
const DSC = req('wallet-seedcheck.cjs');
const DDERIVE = req('wallet-derive.cjs');
const DSWEEP = req('wallet-sweep.cjs');
const DCHAIN = req('wallet-chain.cjs');
const DPATHS = req('wallet-paths.cjs');

const EL_STD = 'cycle rocket west magnet parrot shuffle foot correct salt library feed song';
const EL_SW = 'wild father tree among universe such mobile favorite target dynamic credit identify';
const V = {
  xprv: 'xprv9s21ZrQH143K32jECVM729vWgGq4mUDJCk1ozqAStTphzQtCTuoFmFafNoG1g55iCnBTXUzz3zWnDb5CVLGiFvmaZjuazHDL8a81cPQ8KL6',
  xpub: 'xpub661MyMwAqRbcFWohJWt7PHsFEJfZAvw9ZxwQoDa4SoMgsDDM1T7WK3u9E4edkC4ugRnZ8E4xDZRpk8Rnts3Nbt97dPwT52CwBdDWroaZf8U',
  recv0: '1NNkttn1YvVGdqBW4PR6zvc3Zx3H5owKRf',
  change0: '1KSezYMhAJMWqFbVFB2JshYg69UpmEXR4D',
  swSeed: 'aac2a6302e48577ab4b46f23dbae0774e2e62c796f797d0a1b5faeb528301e3064342dafb79069e7c4c6b8c38ae11d7a973bec0d4f70626f8cc5184a8d0b0756',
  swSeedPp: '4aa29f2aeb0127efb55138ab9e7be83b36750358751906f86c662b21a1ea1370f949e6d1a12fa56d3d93cadda93038c76ac8118597364e46f5156fde6183c82f',
  pp: 'Did you ever hear the tragedy of Darth Plagueis the Wise?',
};
const S = el.ELECTRUM_PREFIX + EL_STD;
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');

test('r23 Electrum Android: offizielle Testvektoren (Seed-Version, xprv/xpub, m/0/0, m/1/0, bip32_seed mit/ohne Extra-Wort)', () => {
  assert.equal(el.electrumVersion(EL_STD), 'standard');
  assert.equal(el.electrumVersion(EL_SW), 'segwit');
  const root = HD.fromSeed(Array.from(seedBytes(S, '')));
  assert.equal(root.toString(), V.xprv);
  assert.equal(root.toPublic().toString(), V.xpub);
  assert.equal(deriveAddress(S, 'm/0/0', '', 'main'), V.recv0);
  assert.equal(deriveAddress(S, 'm/1/0', '', 'main'), V.change0);
  const d = new HdDeriver(S, '', 'main');
  assert.equal(d.address('m/0/0'), V.recv0);
  assert.equal(d.address('m/1/0'), V.change0);
  assert.equal(hex(el.electrumSeed(EL_SW, '')), V.swSeed);
  assert.equal(hex(el.electrumSeed(EL_SW, V.pp)), V.swSeedPp);
  assert.equal(hex(el.electrumSeed('  Cycle  ROCKET west magnét parrot shuffle foot correct salt library feed song ', '')), hex(el.electrumSeed(EL_STD, '')));
  assert.throws(() => deriveAddress(EL_STD, 'm/0/0', '', 'main'), 'ohne Präfix keine BIP39-Rechnung (kein gültiger BIP39-Seed)');
  // Geheimnis-Prüfung
  assert.equal(isValidSecret(S), true);
  assert.equal(isValidSecret(el.ELECTRUM_PREFIX + EL_SW), false);
  assert.equal(validateMnemonic(S), false, 'Eingabefelder bleiben BIP39');
  assert.throws(() => seedBytes(el.ELECTRUM_PREFIX + EL_SW), /Invalid mnemonic/);
  assert.equal(isValidSecretPlaintext(JSON.stringify({ mnemonic: S, passphrase: '' })), true);
});

test('r23 Electrum Android: Eingabe-Erkennung – Standard → Suche, SegWit/2FA → Erklärung', () => {
  assert.deepEqual(detectInput(EL_STD), { kind: 'seed', seed: EL_STD, seedType: 'electrum' });
  assert.equal(detectInput('1. ' + EL_STD.split(' ').join('\n2. ')).seedType, 'electrum');
  assert.equal(detectInput(EL_SW).kind, 'electrum');
  assert.equal(detectInput([...Array(11).fill('abandon'), 'about'].join(' ')).seedType, 'bip39');
  assert.equal(seedTypeOf(S), null, 'Präfix ist keine Eingabe');
});

test('r23 Parität: Seed-Art und Electrum-Seed Android = Desktop (Zufallswörter, gefundene Electrum-Seeds, Extra-Wort)', (t) => {
  if (!DSC || !DDERIVE) { t.skip('Desktop-Quelle fehlt'); return; }
  const WL: string[] = require(path.join(path.dirname(desktopFile('wallet-seedcheck.cjs', true) as string), 'node_modules', 'bip39')).wordlists.english;
  let elCount = 0;
  for (let i = 0; i < 3000; i++) {
    const w = Array.from({ length: i % 7 === 0 ? 13 : 12 }, () => WL[crypto.randomInt(2048)]).join(' ');
    const st = seedTypeOf(w);
    assert.equal(st, DSC.checkSeed(w).seedType, w.split(' ').length + ' Wörter');
    if (st === 'electrum' || st === 'both') {
      elCount++;
      assert.equal(hex(el.electrumSeed(w, 'Ü pin ')), DDERIVE.electrumSeed(w, 'Ü pin ').toString('hex'));
      assert.equal(deriveAddress(el.ELECTRUM_PREFIX + w, 'm/1/7', '', 'main'), DDERIVE.deriveBip32(el.ELECTRUM_PREFIX + w, '', 'm/1/7', 'main').address);
    }
  }
  t.diagnostic('Electrum-Standard-Seeds unter den Zufallswörtern: ' + elCount);
  assert.equal(DDERIVE.deriveBip32(S, V.pp, 'm/0/3', 'test').address, deriveAddress(S, 'm/0/3', V.pp, 'test'));
});

function fakeChain(secret: string, PATHS: Record<string, number>) {
  const d = new HdDeriver(secret, '', 'main');
  const FUND = new Map<string, number>(); const SRC = new Map<string, string>(); const UTXO = new Map<string, chain.Utxo[]>();
  Object.entries(PATHS).forEach(([p, v], i) => {
    const a = d.address(p); FUND.set(a, v);
    const tx = new Transaction();
    tx.addInput({ sourceTXID: crypto.randomBytes(32).toString('hex'), sourceOutputIndex: i, unlockingScript: LockingScript.fromHex('51'), sequence: 0xffffffff });
    tx.addOutput({ satoshis: v, lockingScript: new P2PKH().lock(a) });
    const id = tx.id('hex') as string; SRC.set(id, tx.toHex()); UTXO.set(a, [{ tx_hash: id, tx_pos: 0, value: v, height: 880000 } as chain.Utxo]);
  });
  return { FUND, SRC, UTXO, total: Object.values(PATHS).reduce((s, v) => s + v, 0) };
}

test('r23 Electrum: Suche → EINE ElectrumSV-Wallet (m/0/i + m/1/i), Saldo = alle Münzen, „Alles senden“ nimmt alle; gleiche Funde wie Desktop', async (t) => {
  setActiveNetwork('main');
  const mem = new Map<string, string>();
  setChangeBackend({ get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: string) => { mem.set(k, v); } });
  const P: Record<string, number> = { 'm/0/0': 1200, 'm/0/57': 300, 'm/1/3': 450 };
  const fc = fakeChain(S, P);
  const isUsed = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.has(x) ? 1 : 0]));
  const getBalances = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.get(x) ?? 0]));
  const r = await scanAll({ mnemonic: EL_STD, net: 'main', isUsed, getBalances, rateWaits: [1] });
  assert.equal(r.seedType, 'electrum');
  assert.deepEqual([...new Set(r.hits.map((h) => h.family))], ['electrum-std']);
  assert.deepEqual(r.hits.map((h) => h.path).sort(), Object.keys(P).sort());
  const plan = planImport(r.hits, 'main', EL_STD, '');
  assert.equal(plan.electrum, true);
  assert.equal(plan.secret, S);
  assert.equal(plan.paths[0].path, 'm/0/0');
  assert.equal(plan.paths[0].address, V.recv0);
  assert.deepEqual([...plan.knownPaths].sort(), ['m/0/57', 'm/1/3']);
  assert.equal(plan.totalSats, 1950);
  // BIP39-Seed: Electrum-Familie wird nicht gesucht
  const rb = await scanAll({ mnemonic: createMnemonic(12), net: 'main', isUsed, getBalances, rateWaits: [1], families: FAMILIES.filter((f) => f.id === 'electrum-std' || f.id === 'twetch') });
  assert.equal(rb.seedType, 'bip39');
  assert.equal(rb.hits.length, 0);
  // Saldo + Alles senden mit dem gespeicherten Geheimnis (nichts wird gesendet)
  const orig = { u: (chain as any).fetchAddressUtxos, ur: (chain as any).fetchAddressUtxosRaw, urb: (chain as any).fetchAddressUtxosRawBulk, bb: (chain as any).fetchBalancesBulk, au: (chain as any).fetchAddressesUsed, bulk: (chain as any).fetchRawTxHexBulk, bc: (chain as any).broadcastTx };
  try {
    (chain as any).fetchAddressUtxos = async (x: string) => (fc.UTXO.get(x) ?? []).map((u) => ({ ...u }));
    (chain as any).fetchAddressUtxosRaw = async (x: string) => (fc.UTXO.get(x) ?? []).map((u) => ({ ...u }));
    (chain as any).fetchAddressUtxosRawBulk = async (xs: string[]) => new Map(xs.map((x) => [x, (fc.UTXO.get(x) ?? []).map((u) => ({ ...u }))]));
    (chain as any).fetchBalancesBulk = async (xs: string[]) => new Map(xs.map((x) => [x, fc.FUND.get(x) ?? 0]));
    (chain as any).fetchAddressesUsed = async (xs: string[]) => new Map(xs.map((x) => [x, fc.FUND.has(x) ? 1 : 0]));
    (chain as any).fetchRawTxHexBulk = async (ids: string[]) => new Map(ids.map((x) => [x.toLowerCase(), fc.SRC.get(x) as string]));
    let aRaw: string | null = null;
    (chain as any).broadcastTx = async (raw: string) => { aRaw = raw; throw Object.assign(new Error('HTTP 400 test – nicht senden'), { code: 'TEST_NO_SEND' }); };
    funds.clearFundsSession();
    const ctx = { mnemonic: plan.secret, passphrase: '', path: plan.paths[0].path, address: plan.paths[0].address, net: 'main', extraPaths: plan.knownPaths } as any;
    const f = await funds.collectFunds(ctx, { discover: true, strict: true });
    assert.equal(f.sats, 1950);
    const max = await maxForSend(ctx, 0, 1, 'auto' as any);
    const RCPT = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
    try { await send.sendBsv({ ticket: send.newSendTicket(), mnemonic: plan.secret, passphrase: '', path: plan.paths[0].path, fromAddress: plan.paths[0].address, extraPaths: plan.knownPaths, toAddress: RCPT, amountBsv: max / 1e8, recipients: [{ address: RCPT, sats: max }], feeRate: 'auto' } as any); } catch (e: any) { assert.equal(e.code ?? e.message, 'TEST_NO_SEND'); }
    assert.ok(aRaw, 'TX gebaut');
    const tx = Transaction.fromHex(aRaw as unknown as string);
    assert.equal(tx.inputs.length, 3, 'alle drei Münzen');
    assert.equal(tx.outputs.length, 1);
  } finally {
    Object.assign(chain as any, { fetchAddressUtxos: orig.u, fetchAddressUtxosRaw: orig.ur, fetchAddressUtxosRawBulk: orig.urb, fetchBalancesBulk: orig.bb, fetchAddressesUsed: orig.au, fetchRawTxHexBulk: orig.bulk, broadcastTx: orig.bc });
    funds.clearFundsSession();
  }
  // Desktop findet mit denselben Kettendaten dieselben Pfade
  if (!DSWEEP || !DCHAIN) { t.diagnostic('Desktop-Quelle fehlt – Parität übersprungen'); return; }
  const o = { u: DCHAIN.addressesUsed, b: DCHAIN.balances };
  DCHAIN.addressesUsed = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.has(x) ? 1 : 0]));
  DCHAIN.balances = async (a: string[]) => new Map(a.map((x) => [x, fc.FUND.get(x) ?? 0]));
  try {
    const dr = await DSWEEP.scanAllTemplates({ mnemonic: EL_STD, passphrase: '', network: 'main', gap: 200 });
    assert.equal(dr.seedType, 'electrum');
    assert.equal(dr.best, 'electrumStd');
    assert.deepEqual(dr.templates[0].hits.map((h: any) => h.path).sort(), Object.keys(P).sort());
    assert.deepEqual(dr.templates[0].hits.map((h: any) => h.address).sort(), r.hits.map((h) => h.address).sort());
  } finally { DCHAIN.addressesUsed = o.u; DCHAIN.balances = o.b; }
});

test('r23 Seed, der BIP39 UND Electrum ist: beide Rechnungen gesucht, Wallet nimmt die Rechnung der Haupt-Art', async () => {
  let both: string | null = null;
  for (let i = 0; i < 20000 && !both; i++) { const m = createMnemonic(12); if (seedTypeOf(m) === 'both') both = m; }
  assert.ok(both, 'Wegwerf-Seed, der beides ist');
  const m = both as string;
  const dB = new HdDeriver(m, '', 'main'); const dE = new HdDeriver(el.ELECTRUM_PREFIX + m, '', 'main');
  for (const [fund, wantEl] of [[new Map([[dE.address('m/0/2'), 5000], [dB.address("m/44'/0'/0'/0/1"), 100]]), true], [new Map([[dE.address('m/0/2'), 100], [dB.address("m/44'/0'/0'/0/1"), 5000]]), false]] as const) {
    const r = await scanAll({ mnemonic: m, net: 'main', rateWaits: [1], isUsed: async (a) => new Map(a.map((x) => [x, fund.has(x) ? 1 : 0])), getBalances: async (a) => new Map(a.map((x) => [x, fund.get(x) ?? 0])) });
    assert.equal(r.seedType, 'both');
    assert.equal(r.hits.length, 2);
    const plan = planImport(r.hits, 'main', m, '');
    assert.equal(plan.electrum, wantEl);
    assert.equal(plan.secret, wantEl ? el.ELECTRUM_PREFIX + m : m);
    assert.equal(plan.extraFundedNotImported, 1, 'Treffer der anderen Rechnung wird gemeldet, nicht still gemerkt');
    assert.deepEqual(plan.knownPaths, [wantEl ? 'm/0/2' : "m/44'/0'/0'/0/1"], 'nur Pfade der eigenen Rechnung');
  }
});

test('r23 Bitcoin.com Wallet steht bei BIP44 m/44\'/0\'/0\' (Android-Text = Desktop-Zuordnung)', () => {
  assert.match((FAMILIES.find((f) => f.id === 'bip44-0') as any).label, /Bitcoin\.com/);
  assert.ok(!FAMILIES.some((f) => f.base === "m/44'/145'/0'" && /Bitcoin\.com/.test(f.label)));
  if (DPATHS) assert.match(DPATHS.byId('bip44').wallets, /Bitcoin\.com/);
});

test('r23 Centbee-Tiefensuche: Lücke 3500, nur Centbee; normale Suche findet Index 2500 nicht', async () => {
  assert.equal(CENTBEE_DEEP_GAP, 3500);
  const m = createMnemonic(12);
  const d = new HdDeriver(m, '1234', 'main');
  const fund = new Map([[d.address("m/44'/0/0/2500"), 777], [d.address("m/44'/0/1/3100"), 222]]);
  const isUsed = async (a: string[]) => new Map(a.map((x) => [x, fund.has(x) ? 1 : 0]));
  const getBalances = async (a: string[]) => new Map(a.map((x) => [x, fund.get(x) ?? 0]));
  const normal = await scanAll({ mnemonic: m, passphrase: '1234', net: 'main', isUsed, getBalances, rateWaits: [1], families: FAMILIES.filter((f) => f.id === 'centbee') });
  assert.equal(normal.hits.length, 0);
  const deep = await scanAll({ mnemonic: m, passphrase: '1234', net: 'main', isUsed, getBalances, rateWaits: [1], centbeeDeep: true });
  assert.equal(deep.centbeeDeep, true);
  assert.deepEqual([...new Set(deep.hits.map((h) => h.family))], ['centbee']);
  assert.deepEqual(deep.hits.map((h) => h.path).sort(), ["m/44'/0/0/2500", "m/44'/0/1/3100"]);
  const plan = planImport(deep.hits, 'main', m, '1234');
  assert.equal(plan.paths[0].path, "m/44'/0/0/0");
  assert.equal(plan.totalSats, 999);
});

test('r23 Sicherungsdatei mit ElectrumSV-Geheimnis ist gültig (Android ↔ Desktop)', (t) => {
  const blob = encryptSeed(JSON.stringify({ mnemonic: S, passphrase: '' }), 'r23-test-passwort-1');
  assert.ok(typeof blob === 'string' && blob.length > 20);
  if (!DDERIVE) { t.diagnostic('Desktop-Quelle fehlt'); return; }
  assert.equal(DDERIVE.isValidSecret(S), true);
});
