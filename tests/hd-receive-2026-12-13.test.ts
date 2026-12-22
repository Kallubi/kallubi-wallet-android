/**
 * 1.0.5: rotating receive addresses – same rules and vectors as Desktop tests/r45-rotating-receive.test.js.
 * No network: fetch is a simulated ledger. Test seed = public BIP39 test vector (no real money).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P2PKH, PrivateKey, Transaction } from '@bsv/sdk';
import { parseReceivePath, receiveView, shownIndex, usedMaxFromPaths, MAX_RECEIVE_INDEX } from '../src/services/hdReceive';
import { checkReceive, clearFundsSession, collectFunds, ownAddresses, ownAddressesLocal, receiveInfoLocal } from '../src/services/walletFunds';
import { getDeriver } from '../src/services/hdChange';
import { loadChange, setChangeBackend } from '../src/services/changeStore';
import { _woc429 } from '../src/services/chain';
import { deriveAddress } from '../src/services/wallet';
import type { WalletCtx } from '../src/services/hdChange';
import { setActiveNetwork } from '../src/services/network';
import { clearPending } from '../src/services/pending';

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BASE = "m/44'/0'/0'";
const A = (p: string) => deriveAddress(SEED, p, '', 'main');
const V = { r0: '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA', r1: '1Ak8PffB2meyfYnbXZR9EGfLfFZVpzJvQP', r2: '1MNF5RSaabFwcbtJirJwKnDytsXXEsVsNb' };
const ctx = (path = BASE + '/0/0'): WalletCtx => ({ mnemonic: SEED, passphrase: '', path, address: A(path), net: 'main' });

function memStore() {
  const m = new Map<string, string>();
  setChangeBackend({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) });
  return m;
}
function ledger() {
  const L = { utxos: new Map<string, { tx_hash: string; tx_pos: number; value: number; height: number }[]>(), used: new Map<string, number>(), lagUsed: new Set<string>() };
  const fund = (address: string, value: number, lag = false) => {
    const tx = new Transaction();
    tx.addInput({ sourceTXID: '11'.repeat(32), sourceOutputIndex: 0, unlockingScript: new P2PKH().lock(PrivateKey.fromRandom().toAddress()), sequence: 0xffffffff });
    tx.addOutput({ lockingScript: new P2PKH().lock(address), satoshis: value });
    L.utxos.set(address, [...(L.utxos.get(address) ?? []), { tx_hash: tx.id('hex') as string, tx_pos: 0, value, height: 900000 }]);
    if (lag) L.lagUsed.add(address); else L.used.set(address, (L.used.get(address) ?? 0) + 1);
  };
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200 });
  (globalThis as any).fetch = async (url: string, init?: any): Promise<Response> => {
    const addrs = (): string[] => JSON.parse(init.body).addresses;
    let m: RegExpMatchArray | null;
    if (!url.includes('whatsonchain')) return new Response('nf', { status: 404 });
    if (url.endsWith('/addresses/history/all')) return json(addrs().map((address) => ({ address, confirmed: { result: Array.from({ length: L.used.get(address) ?? 0 }, () => ({ tx_hash: 'aa'.repeat(32), height: 1 })) }, unconfirmed: { result: [] } })));
    if (url.endsWith('/addresses/confirmed/balance')) return json(addrs().map((address) => ({ address, confirmed: (L.utxos.get(address) ?? []).reduce((s, u) => s + u.value, 0) })));
    if (url.endsWith('/addresses/unconfirmed/balance')) return json(addrs().map((address) => ({ address, unconfirmed: 0 })));
    if (url.endsWith('/addresses/unspent/all')) return json(addrs().map((address) => ({ address, unspent: L.utxos.get(address) ?? [] })));
    if ((m = url.match(/\/address\/([^/]+)\/unspent\/all/))) return json({ result: L.utxos.get(m[1]!) ?? [] });
    return new Response('nf', { status: 404 });
  };
  return { L, fund };
}
const reset = () => { setActiveNetwork('main'); clearPending(); clearFundsSession(); _woc429.nextAt = 0; _woc429.pauseUntil = 0; };

test('hdReceive vectors and pure rules (same as Desktop)', () => {
  assert.equal(A(BASE + '/0/0'), V.r0); assert.equal(A(BASE + '/0/1'), V.r1); assert.equal(A(BASE + '/0/2'), V.r2);
  const rv = receiveView(ctx())!;
  for (let i = 0; i < 5; i++) assert.equal(rv.addr(i), A(BASE + '/0/' + i));
  assert.equal(rv.chainId, V.r0);
  assert.equal(shownIndex(0, -1, 0), 0); assert.equal(shownIndex(0, 0, 0), 1); assert.equal(shownIndex(5, 2, 0), 5);
  assert.equal(shownIndex(3, 7, 0), 8); assert.equal(shownIndex(500, 2, 0), 22); assert.equal(shownIndex(500, -1, 0), 19);
  assert.equal(shownIndex(0, -1, 4), 4); assert.equal(shownIndex('x', null, undefined), 0); assert.equal(shownIndex(5000, 5000, 0), MAX_RECEIVE_INDEX - 1);
  assert.equal(usedMaxFromPaths([BASE + '/0/3', BASE + '/1/9', "m/44'/0'/1'/0/7"], BASE), 3);
  assert.deepEqual(parseReceivePath(BASE + '/0/5'), { base: BASE, mainIdx: 5 });
  assert.equal(parseReceivePath(BASE + '/1/0'), null); assert.equal(parseReceivePath('kallubi'), null); assert.equal(parseReceivePath('wif'), null);
});

test('imported single key / Kallubi / change path: fixed address unchanged', async () => {
  memStore(); reset();
  assert.equal(receiveView({ ...ctx(), path: 'wif', mnemonic: '' }), null);
  assert.equal(receiveView({ ...ctx(), path: 'kallubi', address: A('kallubi') })!.kallubi, true); // Kallubi original rotates (tests below)
  assert.equal(receiveView(ctx(BASE + '/1/3')), null);
  const w = { ...ctx(), path: 'wif', mnemonic: '' };
  const ri = await receiveInfoLocal(w);
  assert.equal(ri.rotating, false); assert.equal(ri.address, w.address);
});

test('cursor advances after a payment, never goes back, balance counts main + rotated addresses', async () => {
  const store = memStore(); reset();
  const { fund } = ledger();
  const c = ctx();
  let f = await collectFunds(c);
  assert.equal(f.receive!.address, V.r0); assert.equal(f.receive!.index, 0);
  fund(V.r0, 1000);
  f = await collectFunds(c);
  assert.equal(f.receive!.address, V.r1); assert.equal(f.sats, 1000);
  fund(V.r1, 2000);
  f = await collectFunds(c);
  assert.equal(f.receive!.address, V.r2); assert.equal(f.sats, 3000);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await loadChange())[V.r0], 2, 'cursor saved under the receive chain key');
  // lock/unlock: session memory gone, saved cursor keeps it
  clearFundsSession();
  assert.equal((await receiveInfoLocal(c)).address, V.r2);
  const mine = await ownAddresses(c);
  assert.ok(mine.includes(V.r0) && mine.includes(V.r1) && mine.includes(V.r2));
  const local = await ownAddressesLocal(c);
  assert.ok(local.includes(V.r2) && local.includes(A(BASE + '/0/21')));
  assert.ok(store.size >= 1);
});

test('payment to the shown address counts even before the chain marks it used', async () => {
  memStore(); reset();
  const { fund } = ledger();
  const c = ctx();
  fund(V.r0, 700);
  await collectFunds(c); // shows r1
  fund(V.r1, 900, true); // balance knows, "used" lags
  const f = await collectFunds(c);
  assert.equal(f.sats, 1600);
  assert.equal(f.receive!.address, V.r1);
});

test('restore on a fresh device: gap scan finds every rotated address; send (discover) uses their coins', async () => {
  memStore(); reset();
  const { fund } = ledger();
  [0, 1, 2, 7].forEach((i, k) => fund(A(BASE + '/0/' + i), 100 * (k + 1)));
  const c = ctx();
  const f = await collectFunds(c, { discover: true, strict: true });
  assert.equal(f.sats, 1000);
  assert.equal(f.receive!.index, 8);
  assert.ok(f.coins.some((x) => x.address === A(BASE + '/0/7') && x.path === BASE + '/0/7'));
  assert.equal(f.change!.addresses.length, 0, 'change chain untouched (next change address stays /1/0)');
});

// ---- 1.0.5 (Karl 20:20): Kallubi original wallets rotate onto the BIP44 receive chain of the same seed ----
const kctx = (): WalletCtx => ({ mnemonic: SEED, passphrase: '', path: 'kallubi', address: A('kallubi'), net: 'main' });

test('Kallubi original: own address while unused, then BIP44 /0/0, /0/1; balance counts the Kallubi address; survives lock', async () => {
  const store = memStore(); reset();
  const { fund } = ledger();
  const c = kctx();
  assert.notEqual(c.address, V.r0);
  let f = await collectFunds(c);
  assert.equal(f.receive!.address, c.address); assert.equal(f.receive!.path, 'kallubi'); assert.equal(f.receive!.rotating, true);
  fund(c.address, 1000); // Karl's case
  f = await collectFunds(c);
  assert.equal(f.receive!.address, V.r0); assert.equal(f.receive!.path, BASE + '/0/0'); assert.equal(f.sats, 1000);
  fund(V.r0, 2000);
  f = await collectFunds(c);
  assert.equal(f.receive!.address, V.r1); assert.equal(f.sats, 3000);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await loadChange())[c.address], 1, 'Kallubi-used flag stored under the Kallubi address');
  clearFundsSession();
  assert.equal((await receiveInfoLocal(c)).address, V.r1);
  const mine = await ownAddressesLocal(c);
  assert.ok(mine.includes(c.address) && mine.includes(V.r0) && mine.includes(V.r1));
  assert.ok(store.size >= 1);
});

test('Kallubi original: checkReceive (one bulk request) advances right after a payment', async () => {
  memStore(); reset();
  const { fund } = ledger();
  const c = kctx();
  await collectFunds(c);
  let r = await checkReceive(c);
  assert.equal(r.advanced, false); assert.equal(r.receive!.address, c.address);
  fund(c.address, 500);
  r = await checkReceive(c);
  assert.equal(r.advanced, true); assert.equal(r.receive!.address, V.r0);
  fund(V.r0, 1); fund(V.r1, 1);
  r = await checkReceive(c);
  assert.equal(r.advanced, true); assert.equal(r.receive!.address, V.r2);
  // BIP44 wallet: same light check
  // same seed: /0/0 + /0/1 are used on the chain → the BIP44 wallet of this seed also shows /0/2
  memStore(); reset();
  const b = ctx();
  r = await checkReceive(b);
  assert.equal(r.receive!.address, V.r2);
  ledger(); memStore(); reset();
  r = await checkReceive(ctx());
  assert.equal(r.receive!.address, V.r0, 'fresh chain: nothing used → /0/0');
});

test('Kallubi original restore on a fresh device: finds the Kallubi address + rotated BIP44 ones; send keys match', async () => {
  memStore(); reset();
  const { fund } = ledger();
  const c = kctx();
  fund(c.address, 100); fund(V.r0, 200); fund(A(BASE + '/0/3'), 300);
  const f = await collectFunds(c, { discover: true, strict: true });
  assert.equal(f.sats, 600);
  assert.equal(f.receive!.index, 4);
  const d = getDeriver(SEED, '', 'main');
  for (const coin of f.coins) {
    const key = coin.path === 'kallubi' ? null : d.privateKey(coin.path);
    if (key) assert.equal(key.toPublicKey().toAddress('mainnet'), coin.address);
  }
  assert.ok(f.coins.some((x) => x.address === c.address)); assert.ok(f.coins.some((x) => x.address === A(BASE + '/0/3') && x.path === BASE + '/0/3'));
});

// ---- 1.0.5 (Karl 21:40): paired Offline Signer (watch-only) rotates inside the pairing set (20 receive addresses) ----
import { checkOfflineReceive, clearOfflineReceive, offlinePick } from '../src/services/offline/offlineReceive';
const offSet = (n: number) => Array.from({ length: n }, (_, i) => A("m/44'/0'/7'/0/" + i));

test('offline signer: first unused set address, one bulk request, advances after a payment, forward only, survives lock', async () => {
  memStore(); reset(); clearOfflineReceive();
  const { fund } = ledger();
  const set = offSet(20);
  let r = await checkOfflineReceive(set);
  assert.equal(r.address, set[0]); assert.equal(r.count, 20); assert.equal(r.exhausted, false);
  fund(set[0]!, 1000);
  r = await checkOfflineReceive(set);
  assert.equal(r.advanced, true); assert.equal(r.address, set[1]);
  fund(set[1]!, 1); fund(set[4]!, 1);
  r = await checkOfflineReceive(set);
  assert.equal(r.address, set[5]);
  await new Promise((x) => setTimeout(x, 20));
  assert.equal((await loadChange())[set[0]!], 5);
  clearFundsSession(); // lock clears memory; the stored cursor keeps it
  ledger();
  r = await checkOfflineReceive(set);
  assert.equal(r.address, set[5]);
});

test('offline signer: set exhausted → last address + re-pair flag; pure rules same as Desktop', async () => {
  memStore(); reset(); clearOfflineReceive();
  const { fund } = ledger();
  const set = offSet(20);
  set.forEach((a) => fund(a, 1));
  const r = await checkOfflineReceive(set);
  assert.equal(r.address, set[19]); assert.equal(r.exhausted, true);
  assert.deepEqual(offlinePick(20, 0, 19), { index: 19, exhausted: true });
  assert.deepEqual(offlinePick(20, 0, 3), { index: 4, exhausted: false });
  assert.deepEqual(offlinePick(20, 50, -1), { index: 19, exhausted: false });
  assert.equal(offlinePick(0, 0, 0), null);
});
