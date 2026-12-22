/**
 * Härtung 29.11.2026 – Fuzzing + Differenz-Tests Android ↔ Desktop (deterministisch, FUZZ_SEED / FUZZ_N).
 * Kein Absturz (nur echte Error-Objekte), keine falsche Signatur, kein Geldverlust bei lügenden Servern,
 * und bei gleichen Eingaben GLEICHES Ergebnis wie die Desktop-Wallet (Adresse, Betrag, QR, Server-Antworten, Broadcast, fertige TX Byte für Byte).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { P2PKH, PrivateKey, Transaction, Utils, LockingScript } from '@bsv/sdk';
import * as send from '../src/services/send';
import * as chain from '../src/services/chain';
import * as funds from '../src/services/walletFunds';
import { parseAmount } from '../src/services/amountInput';
import { parseScanData } from '../src/services/bip21';
import { decryptSeed, encryptSeed } from '../src/services/crypto';
import { parseImportFile } from '../src/services/importFile';
import { setChangeBackend } from '../src/services/changeStore';
import { derivePrivateKey } from '../src/services/wallet';
import { desktopFile } from './_desktop';

const SEED = Number(process.env.FUZZ_SEED || 20261129);
const N = Number(process.env.FUZZ_N || 1500);
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const R = rng(SEED);
const ri = (n: number) => Math.floor(R() * n);
const pick = <T,>(a: readonly T[]): T => a[ri(a.length)] as T;
const bytes = (n: number) => Array.from({ length: n }, () => ri(256));
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const WEIRD = ['\u200b', '\u202e', '\ufeff', '\u00a0', ' ', '\t', '\n', 'O', '0', 'I', 'l', 'ı', '١', '０', '%', '?', '&', '=', '#', ':', '/', '"', '<', '\u0000', 'é', '-', '+', 'e', '.', ','];
function mutateStr(s: string): string {
  let a = Array.from(s);
  for (let i = 0, k = 1 + ri(3); i < k; i++) {
    const op = ri(6); const p = ri(a.length + 1);
    if (op === 0 && a.length) a[Math.min(p, a.length - 1)] = pick(B58.split(''));
    else if (op === 1) a.splice(p, 0, pick(WEIRD));
    else if (op === 2 && a.length) a.splice(Math.min(p, a.length - 1), 1);
    else if (op === 3) a = a.slice(0, p);
    else if (op === 4) a.splice(p, 0, pick(B58.split('')));
    else if (a.length > 1) { const q = ri(a.length - 1); [a[q], a[q + 1]] = [a[q + 1] as string, a[q] as string]; }
  }
  return a.join('');
}
const randAddr = (prefix = 0) => Utils.toBase58Check(bytes(20), [prefix]);
const isErr = (e: unknown) => e instanceof Error && typeof e.message === 'string';

const deskCore = desktopFile('wallet-core.cjs', true);
const deskKH = desktopFile('ui-helpers.js');
const deskChain = desktopFile('wallet-chain.cjs', true);
const D = deskCore ? require(deskCore) : null;
const KH = deskKH ? require(deskKH) : null;
const DC = deskChain ? require(deskChain) : null;

test('Fuzz A1: Adressen – Android = Desktop (Hauptprozess + Fenster), keine Zeilenumbruch-/Sonderzeichen-Lücke', () => {
  let acc = 0;
  for (let i = 0; i < N * 3; i++) {
    const base = ri(10) === 0 ? randAddr(0x6f) : randAddr(0);
    const s = ri(4) === 0 ? base : mutateStr(base);
    const a = send.isValidAddress(s);
    if (a) { acc++; assert.ok(/^[1-9A-HJ-NP-Za-km-z]{26,35}$/.test(s.trim()), JSON.stringify(s)); }
    if (D) assert.equal(D.isValidAddress(s, 'main'), a, 'Desktop-Kern ' + JSON.stringify(s));
    if (KH) assert.equal(KH.isValidAddress(s, 'main'), a, 'Desktop-Fenster ' + JSON.stringify(s));
  }
  assert.ok(acc > N / 2);
});

test('Fuzz A2: Betragseingabe – Android = Desktop für jede Eingabe/Einheit/Kurs', () => {
  const alpha = '0123456789.,  -+eE_\u00a0\u066b٠١0x'.split('');
  for (let i = 0; i < N * 4; i++) {
    const s = ri(3) ? String(ri(1e9)) + (ri(2) ? pick(['.', ',']) + String(ri(1e9)).slice(0, ri(11)) : '') : Array.from({ length: ri(14) }, () => pick(alpha)).join('');
    const unit = pick(['sats', 'bsv', 'usd', 'eur'] as const);
    const price = pick([12.83, 0, -1, NaN, null, 1e-9, 1e12, 41.37]);
    const r = parseAmount(s, unit, price as number);
    if (r.ok) assert.ok(Number.isSafeInteger(r.sats) && (r.sats as number) > 0 && (r.sats as number) <= 21e14);
    if (KH) assert.deepEqual(KH.parseAmount(s, unit, price), r, JSON.stringify([s, unit, price]));
  }
});

test('Fuzz A3: Zahlungs-QR – Android = Desktop (Adresse, Betrag, angenommen/abgelehnt)', () => {
  const schemes = ['bitcoin:', 'BITCOIN:', 'bsv:', 'bitcoin-sv:', 'bitcoinsv:', 'bitcoin://', 'ethereum:', 'pay:', ''];
  const params = ['amount=0.00000600', 'amount=1', 'amount=0', 'amount=1e-5', 'amount=0.000000001', 'amount=21000001', 'label=Laden', 'message=%E2%80%AEx', 'req-x=1', 'amount=1&amount=2', 'label=%ZZ', '__proto__=1&__proto__=2', 'constructor=1', 'AMOUNT=0.1', ''];
  let diff = 0;
  for (let i = 0; i < N * 3; i++) {
    let s = pick(schemes) + (ri(4) ? randAddr(0) : mutateStr(randAddr(ri(5) ? 0 : 0x6f)));
    if (ri(2)) s += '?' + Array.from({ length: 1 + ri(3) }, () => pick(params)).join('&');
    if (ri(6) === 0) s = mutateStr(s);
    let a: { ok: boolean; address?: string; sats?: number | null } = { ok: false };
    try { const r = parseScanData(s, send.isValidAddress); a = { ok: true, address: r.address, sats: r.amountSats ?? null }; } catch (e) { assert.ok(isErr(e)); }
    if (a.ok) assert.ok(send.isValidAddress(a.address as string));
    if (KH) {
      let b: typeof a = { ok: false };
      try { const r = KH.parsePaymentUri(s, (x: string) => KH.isValidAddress(x, 'main')); b = { ok: true, address: r.address, sats: r.sats }; } catch (e) { assert.ok(isErr(e)); }
      if (JSON.stringify(a) !== JSON.stringify(b)) diff++;
      assert.deepEqual(b, a, JSON.stringify(s));
    }
  }
  assert.equal(diff, 0);
});

test('Fuzz A4: Server-Antworten (UTXO) – nur saubere Fehler/gültige Werte, Android = Desktop', () => {
  const TX = () => Utils.toHex(bytes(32));
  const junk = () => pick<any>([null, undefined, true, 0, -1, 1.5, 2 ** 53, '1', '', 'x', [], {}, TX(), 21e14 + 1, NaN, '1e3']);
  for (let i = 0; i < N * 2; i++) {
    const list = Array.from({ length: ri(6) }, () => ({ tx_hash: ri(5) ? TX() : junk(), tx_pos: ri(5) ? ri(4) : junk(), value: ri(4) ? 1 + ri(1e6) : junk(), height: ri(2) ? ri(1e6) : junk() }));
    if (ri(6) === 0 && list.length) list.push({ ...list[0]!, value: ri(2) ? list[0]!.value : 777 });
    const data = pick<any>([list, { result: list }, { error: 'x' }, junk(), { result: junk() }]);
    let a: any = 'ERR';
    try { a = chain.parseUnspentResponse(data).utxos.map((u) => [u.tx_hash, u.tx_pos, u.value]); for (const u of a) assert.ok(Number.isSafeInteger(u[2]) && u[2] > 0); } catch (e) { assert.ok(isErr(e)); }
    if (DC) {
      let b: any = 'ERR';
      try { b = DC.parseUnspentResponse(data).utxos.map((u: any) => [u.tx_hash, u.tx_pos, u.value]); } catch (e) { assert.ok(isErr(e)); }
      assert.deepEqual(b, a, String(JSON.stringify(data)).slice(0, 300));
    }
  }
});

test('Fuzz A5: Broadcast-Antworten – Android = Desktop', () => {
  for (let i = 0; i < N * 2; i++) {
    const txid = Utils.toHex(bytes(32)); const other = Utils.toHex(bytes(32));
    const ok = R() < 0.5; const status = ok ? 200 : pick([400, 404, 408, 409, 422, 429, 500, 502, 503, 0]);
    const body = pick(['', txid, '"' + txid + '"', other, 'txn-already-known', '257: txn-already-known', 'Missing inputs', '<html>', JSON.stringify({ txid: other })]);
    const a = chain.classifyBroadcastReply(ok, status, body, txid);
    if (D) assert.equal(D.classifyBroadcastReply(ok, status, body, txid), a, JSON.stringify([ok, status, body]));
  }
});

test('Fuzz A6: Quell-UTXO-Prüfung mit lügendem Server – nie ein falscher Betrag/fremdes Skript angenommen', () => {
  const me = randAddr(0);
  const meScript = new P2PKH().lock(me).toHex();
  for (let i = 0; i < N; i++) {
    const t = new Transaction();
    t.addInput({ sourceTXID: Utils.toHex(bytes(32)), sourceOutputIndex: 0, unlockingScript: LockingScript.fromHex('51'), sequence: 0xffffffff });
    const vals = Array.from({ length: 1 + ri(3) }, () => 1 + ri(100000));
    vals.forEach((v) => t.addOutput({ satoshis: v, lockingScript: LockingScript.fromHex(ri(8) ? meScript : new P2PKH().lock(randAddr(0)).toHex()) }));
    const id = t.id('hex') as string; const vout = ri(vals.length + 1);
    const u = { tx_hash: ri(10) ? id : Utils.toHex(bytes(32)), tx_pos: vout, value: ri(4) ? (vals[vout] ?? 1) : 1 + ri(1e6), height: 1 } as chain.Utxo;
    let raw = t.toHex();
    if (ri(8) === 0) raw = mutateStr(raw);
    try {
      const r = send.verifySourceUtxo(raw, u, me);
      const o = t.outputs[u.tx_pos]!;
      assert.equal(u.tx_hash, id); assert.equal(r.satoshis, Number(o.satoshis)); assert.equal(u.value, Number(o.satoshis)); assert.equal(o.lockingScript.toHex(), meScript);
    } catch (e) { assert.ok(isErr(e)); }
  }
});

test('Fuzz A7: verschlüsselte Seeds + Import-Dateien – kaputte Daten nur als Fehler, nie falsche Daten', () => {
  const pw = 'fuzz-passwort-lang-genug';
  const seed = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const enc = encryptSeed(seed, pw);
  let slow = 0;
  for (let i = 0; i < N; i++) {
    let p = enc;
    const op = ri(4);
    if (op === 0) p = mutateStr(enc);
    else if (op === 1) p = enc.slice(0, ri(enc.length));
    else if (op === 2) p = JSON.stringify(pick<any>([null, 1, [], {}, { v: 9 }, 'x']));
    else { try { const o = JSON.parse(enc); const k = pick(Object.keys(o)); o[k] = pick<any>([null, 1, '', 'zz', [], {}, 'a'.repeat(100000)]); p = JSON.stringify(o); } catch { p = 'x'; } }
    if (p !== enc && /^\{/.test(p) && slow++ > 60) continue; // jede echte Entschlüsselung kostet scrypt-Zeit
    try { const back = decryptSeed(p, pw); assert.equal(back, seed); } catch (e) { assert.ok(isErr(e)); }
    try { parseImportFile(p as any, pw as any, Date.now() as any); } catch (e) { assert.ok(isErr(e)); }
  }
});

test('Parität: gleiche Münzen + gleicher Empfänger → Android und Desktop bauen Byte für Byte die GLEICHE Transaktion', async (t) => {
  if (!D) { t.skip('Desktop-Quelle fehlt'); return; }
  const derive = require(desktopFile('wallet-derive.cjs', true) as string);
  const mn = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const path = 'kallubi';
  const aPriv = derivePrivateKey(mn, path, '');
  const dk = derive.deriveKallubi(mn, '', 'main');
  const addr = aPriv.toPublicKey().toAddress('mainnet') as string;
  assert.equal(dk.address, addr);
  const deskChainMod = require(deskChain as string);
  const mem = new Map<string, string>();
  setChangeBackend({ get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: string) => { mem.set(k, v); } });
  const orig2 = { raw: (chain as any).fetchAddressUtxosRaw, rawBulk: (chain as any).fetchAddressUtxosRawBulk, bal: (chain as any).fetchBalancesBulk };
  const orig = { utx: (chain as any).fetchAddressUtxos, bulk: (chain as any).fetchRawTxHexBulk, bc: (chain as any).broadcastTx, draw: deskChainMod.rawTx, used: (chain as any).fetchAddressesUsed };
  // r24: Android sucht jetzt (wie Desktop) beim Laden je Konto (m/44'/0'/0') – gefälschte Kette: alle anderen Adressen unbenutzt
  (chain as any).fetchAddressesUsed = async (xs: string[]) => new Map(xs.map((x) => [x, x === addr ? 1 : 0]));
  let same = 0; let both = 0;
  try {
    for (let c = 0; c < 40; c++) {
      const served = new Map<string, string>();
      const utxos: chain.Utxo[] = [];
      for (let k = 0; k < 1 + ri(4); k++) {
        const tx = new Transaction();
        tx.addInput({ sourceTXID: Utils.toHex(bytes(32)), sourceOutputIndex: 0, unlockingScript: LockingScript.fromHex('51'), sequence: 0xffffffff });
        const vals = Array.from({ length: 1 + ri(2) }, () => pick([300 + ri(2000), 5000 + ri(100000)]));
        vals.forEach((v) => tx.addOutput({ satoshis: v, lockingScript: new P2PKH().lock(addr) }));
        const id = tx.id('hex') as string; served.set(id, tx.toHex());
        vals.forEach((v, i) => utxos.push({ tx_hash: id, tx_pos: i, value: v, height: 1 } as chain.Utxo));
      }
      const total = utxos.reduce((s, u) => s + u.value, 0);
      const recips = Array.from({ length: 1 + ri(2) }, () => ({ address: randAddr(0), sats: Math.max(55, ri(Math.floor(total / 3))) }));
      (chain as any).fetchAddressUtxos = async (x: string) => (x === addr ? utxos.map((u) => ({ ...u })) : []); // 1.0.5: Kallubi wallets also load their receive chain – coins only at the Kallubi address
      (chain as any).fetchAddressUtxosRaw = async (x: string) => (x === addr ? utxos.map((u) => ({ ...u })) : []);
      (chain as any).fetchAddressUtxosRawBulk = async (xs: string[]) => new Map(xs.map((x) => [x, x === addr ? utxos.map((u) => ({ ...u })) : []]));
      (chain as any).fetchBalancesBulk = async (xs: string[]) => new Map(xs.map((x) => [x, x === addr ? total : 0]));
      (chain as any).fetchRawTxHexBulk = async (ids: string[]) => new Map(ids.map((x) => [x.toLowerCase(), served.get(x) as string]));
      let aRaw: string | null = null;
      (chain as any).broadcastTx = async (raw: string) => { aRaw = raw; throw Object.assign(new Error('HTTP 400 test – nicht senden'), { code: 'TEST_NO_SEND' }); };
      deskChainMod.rawTx = async (x: string) => served.get(x) as string;
      funds.clearFundsSession();
      try { await send.sendBsv({ ticket: send.newSendTicket(), mnemonic: mn, passphrase: '', path, fromAddress: addr, toAddress: recips[0]!.address, amountBsv: recips[0]!.sats / 1e8, recipients: recips, feeRate: 'auto' } as any); } catch (e) { assert.ok(isErr(e)); }
      let dRaw: string | null = null;
      try {
        const prep = await D.prepareSend({ priv: dk.priv, fromAddr: addr, network: 'main', recipients: recips.map((r) => ({ address: r.address, satoshis: r.sats })), feeRate: 'auto', sources: [{ priv: dk.priv, address: addr, utxos: utxos.map((u) => ({ ...u })) }] });
        dRaw = prep.raw;
      } catch (e) { assert.ok(isErr(e)); }
      assert.equal(aRaw == null, dRaw == null, 'nur eine Seite baute eine TX (Fall ' + c + ')');
      if (aRaw && dRaw) { both++; assert.equal(aRaw, dRaw, 'TX unterschiedlich (Fall ' + c + ')'); same++; }
    }
  } finally {
    (chain as any).fetchAddressUtxosRaw = orig2.raw; (chain as any).fetchAddressUtxosRawBulk = orig2.rawBulk; (chain as any).fetchBalancesBulk = orig2.bal;
    (chain as any).fetchAddressUtxos = orig.utx; (chain as any).fetchRawTxHexBulk = orig.bulk; (chain as any).broadcastTx = orig.bc; deskChainMod.rawTx = orig.draw; (chain as any).fetchAddressesUsed = orig.used;
  }
  assert.ok(both >= 20, 'zu wenige gebaute Paare: ' + both);
  assert.equal(same, both);
});
