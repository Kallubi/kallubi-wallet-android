/**
 * 1.0.5 final round (M1, same rules as Desktop tests/r47-receive-final.test.js): a wrong "used" answer can never hide a payment.
 * No network: fetch is a simulated ledger. Test seed = public BIP39 test vector (no real money).
 * The mock lies only on multi-address "used" requests; the single-address history confirmation tells the truth.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P2PKH, PrivateKey, Transaction } from '@bsv/sdk';
import { checkReceive, clearFundsSession, collectFunds, ownAddresses } from '../src/services/walletFunds';
import { checkOfflineReceive, clearOfflineReceive } from '../src/services/offline/offlineReceive';
import { bumpChange, setChangeBackend } from '../src/services/changeStore';
import { _woc429 } from '../src/services/chain';
import { deriveAddress } from '../src/services/wallet';
import { clearConfirm, confirmAhead, seenTop } from '../src/services/hdReceive';
import type { WalletCtx } from '../src/services/hdChange';
import { setActiveNetwork } from '../src/services/network';
import { clearPending } from '../src/services/pending';

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BASE = "m/44'/0'/0'";
const A = (i: number) => deriveAddress(SEED, BASE + '/0/' + i, '', 'main');
const ctx = (): WalletCtx => ({ mnemonic: SEED, passphrase: '', path: BASE + '/0/0', address: A(0), net: 'main' });

function memStore() {
  const m = new Map<string, string>();
  setChangeBackend({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) });
  return m;
}
function ledger() {
  const L = { utxos: new Map<string, { tx_hash: string; tx_pos: number; value: number; height: number }[]>(), used: new Set<string>(), lie: false };
  const fund = (address: string, value: number, markUsed = true) => {
    const tx = new Transaction();
    tx.addInput({ sourceTXID: '11'.repeat(32), sourceOutputIndex: 0, unlockingScript: new P2PKH().lock(PrivateKey.fromRandom().toAddress()), sequence: 0xffffffff });
    tx.addOutput({ lockingScript: new P2PKH().lock(address), satoshis: value });
    L.utxos.set(address, [...(L.utxos.get(address) ?? []), { tx_hash: tx.id('hex') as string, tx_pos: 0, value, height: 900000 }]);
    if (markUsed) L.used.add(address);
  };
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200 });
  (globalThis as any).fetch = async (url: string, init?: any): Promise<Response> => {
    const addrs = (): string[] => JSON.parse(init.body).addresses;
    if (!url.includes('whatsonchain')) return new Response('nf', { status: 404 });
    if (url.endsWith('/addresses/history/all')) {
      const list = addrs();
      const lying = L.lie && list.length > 1;
      return json(list.map((address) => ({ address, confirmed: { result: lying || L.used.has(address) ? [{ tx_hash: 'aa'.repeat(32), height: 1 }] : [] }, unconfirmed: { result: [] } })));
    }
    if (url.endsWith('/addresses/confirmed/balance')) return json(addrs().map((address) => ({ address, confirmed: (L.utxos.get(address) ?? []).reduce((s, u) => s + u.value, 0) })));
    if (url.endsWith('/addresses/unconfirmed/balance')) return json(addrs().map((address) => ({ address, unconfirmed: 0 })));
    if (url.endsWith('/addresses/unspent/all')) return json(addrs().map((address) => ({ address, unspent: L.utxos.get(address) ?? [] })));
    const m = url.match(/\/address\/([^/]+)\/unspent\/all/);
    if (m) return json({ result: L.utxos.get(m[1]!) ?? [] });
    return new Response('nf', { status: 404 });
  };
  return { L, fund };
}
const reset = () => { setActiveNetwork('main'); clearPending(); clearFundsSession(); clearConfirm(); _woc429.nextAt = 0; _woc429.pauseUntil = 0; };

test('M1: a lying "used" server moves the shown address only one step per check', async () => {
  memStore(); reset();
  const { L } = ledger();
  await collectFunds(ctx());
  L.lie = true;
  let r = await checkReceive(ctx());
  for (let k = 0; k < 5; k++) r = await checkReceive(ctx());
  assert.ok((r.receive?.index ?? 99) <= 6, 'index ' + r.receive?.index);
});

test('M1: stored cursor 120 (old wrong answer), restart, payment at 120 stays visible and spendable, then the shown address follows it', async () => {
  memStore(); reset();
  const { L, fund } = ledger();
  await bumpChange(A(0), 120);
  clearFundsSession();
  fund(A(120), 4321, false); // the used index even lags behind
  let f = await collectFunds(ctx());
  assert.equal(f.sats, 4321);
  assert.ok(f.coins.some((c) => c.address === A(120) && c.path === BASE + '/0/120'));
  assert.ok((await ownAddresses(ctx())).includes(A(120)), 'part of the own history set');
  L.used.add(A(120));
  clearFundsSession();
  f = await collectFunds(ctx());
  assert.equal(f.receive?.index, 121);
  assert.equal(seenTop(120, 19), 120);
  assert.equal(seenTop(0, 5), 5);
});

test('M1: a real use ahead (other program, same seed) still counts after the history confirms it', async () => {
  memStore(); reset();
  const { L } = ledger();
  await collectFunds(ctx());
  L.used.add(A(5));
  const r = await checkReceive(ctx());
  assert.equal(r.receive?.index, 6);
});

test('M1: confirmAhead tries at most 3, highest first, remembers failures', async () => {
  clearConfirm();
  const asked: string[] = [];
  assert.equal(await confirmAhead([{ i: 3, a: 'a3' }, { i: 9, a: 'a9' }, { i: 7, a: 'a7' }, { i: 5, a: 'a5' }], async (a) => { asked.push(a); return a === 'a3'; }), -1);
  assert.deepEqual(asked, ['a9', 'a7', 'a5']);
  const again: string[] = [];
  assert.equal(await confirmAhead([{ i: 9, a: 'a9' }, { i: 3, a: 'a3' }], async (a) => { again.push(a); return true; }), 3);
  assert.deepEqual(again, ['a3']);
  assert.equal(await confirmAhead([{ i: 1, a: 'x' }], null), -1);
});

test('M1 offline signer: lying server moves one step per check; stored shown index counts; noteShown reports it', async () => {
  memStore(); reset(); clearOfflineReceive();
  const { L } = ledger();
  const set = Array.from({ length: 40 }, (_, i) => A(300 + i));
  const notes: number[] = [];
  L.lie = true;
  let r = await checkOfflineReceive(set, undefined, { noteShown: async (i) => { notes.push(i); } });
  for (let k = 0; k < 5; k++) r = await checkOfflineReceive(set, undefined, { noteShown: async (i) => { notes.push(i); } });
  assert.ok(r.index <= 6, 'index ' + r.index);
  assert.equal(notes[notes.length - 1], r.index);
  memStore(); clearOfflineReceive(); L.lie = false;
  L.used.add(set[12]!);
  r = await checkOfflineReceive(set, undefined, { shown: 15 });
  assert.equal(r.index, 15, 'hits inside the shown range count; never below the stored shown index');
});
