/**
 * N10: a "used" answer moves the shown receive address only when the single-address history has a real entry.
 * Public BIP39 test vector. Bulk "used" (more than one address) can lie; the single-address history tells the truth.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReceive, clearFundsSession, collectFunds } from '../src/services/walletFunds';
import { checkOfflineReceive, clearOfflineReceive } from '../src/services/offline/offlineReceive';
import { setChangeBackend } from '../src/services/changeStore';
import { _woc429 } from '../src/services/chain';
import { deriveAddress } from '../src/services/wallet';
import { clearConfirm } from '../src/services/hdReceive';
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
}
function ledger() {
  const L = { hist: new Set<string>(), lieBulk: false };
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200 });
  (globalThis as any).fetch = async (url: string, init?: any): Promise<Response> => {
    const addrs = (): string[] => JSON.parse(init.body).addresses;
    if (!url.includes('whatsonchain')) return new Response('nf', { status: 404 });
    if (url.endsWith('/addresses/history/all')) {
      const list = addrs();
      const lying = L.lieBulk && list.length > 1;
      return json(list.map((address) => ({ address, confirmed: { result: lying || L.hist.has(address) ? [{ tx_hash: 'aa'.repeat(32), height: 1 }] : [] }, unconfirmed: { result: [] } })));
    }
    if (url.endsWith('/addresses/confirmed/balance')) return json(addrs().map((address) => ({ address, confirmed: 0 })));
    if (url.endsWith('/addresses/unconfirmed/balance')) return json(addrs().map((address) => ({ address, unconfirmed: 0 })));
    if (url.endsWith('/addresses/unspent/all')) return json(addrs().map((address) => ({ address, unspent: [] })));
    return new Response('nf', { status: 404 });
  };
  return L;
}
const reset = () => { setActiveNetwork('main'); clearPending(); clearFundsSession(); clearConfirm(); clearOfflineReceive(); _woc429.nextAt = 0; _woc429.pauseUntil = 0; };

test('N10: lying bulk "used" without a history entry does not move the shown address', async () => {
  memStore(); reset();
  const L = ledger();
  await collectFunds(ctx());
  L.lieBulk = true;
  let r = await checkReceive(ctx());
  for (let k = 0; k < 6; k++) r = await checkReceive(ctx());
  assert.equal(r.receive?.index, 0, 'index ' + r.receive?.index);
});

test('N10: a real history entry on the shown address still moves on', async () => {
  memStore(); reset();
  const L = ledger();
  await collectFunds(ctx());
  L.hist.add(A(0));
  const r = await checkReceive(ctx());
  assert.equal(r.receive?.index, 1);
});

test('N10 offline: lying bulk "used" without history does not move; real history does', async () => {
  memStore(); reset();
  const L = ledger();
  const set = Array.from({ length: 40 }, (_, i) => A(300 + i));
  L.lieBulk = true;
  let r = await checkOfflineReceive(set);
  for (let k = 0; k < 6; k++) r = await checkOfflineReceive(set);
  assert.equal(r.index, 0, 'index ' + r.index);
  L.lieBulk = false;
  L.hist.add(set[0]!);
  r = await checkOfflineReceive(set);
  assert.equal(r.index, 1);
});


// F3 (16.12.): the account gap scan of the balance load alone never moves the shown address
test('F3: lying bulk "used" in the balance-load scan does not move the shown address', async () => {
  memStore(); reset();
  const L = ledger();
  L.lieBulk = true;
  const f = await collectFunds(ctx());
  assert.equal(f.receive?.index, 0, 'index ' + f.receive?.index);
  const r = await checkReceive(ctx());
  assert.equal(r.receive?.index, 0, 'index ' + r.receive?.index);
});

test('F3: real history on 0..45 (like wallet A) → shown address 46 after the balance load', async () => {
  memStore(); reset();
  const L = ledger();
  for (let i = 0; i <= 45; i++) L.hist.add(A(i));
  const f = await collectFunds(ctx());
  assert.equal(f.receive?.index, 46, 'index ' + f.receive?.index);
});

test('F3: top scan hit fake, lower real → stops at the real one', async () => {
  memStore(); reset();
  const L = ledger();
  for (let i = 0; i <= 4; i++) L.hist.add(A(i));
  // A(7) answers "used" in bulk but has no single-address history
  const orig = (globalThis as any).fetch;
  (globalThis as any).fetch = async (url: string, init?: any) => {
    if (url.endsWith('/addresses/history/all')) {
      const list: string[] = JSON.parse(init.body).addresses;
      if (list.length > 1 && list.includes(A(7))) {
        return new Response(JSON.stringify(list.map((address) => ({ address, confirmed: { result: L.hist.has(address) || address === A(7) ? [{ tx_hash: 'aa'.repeat(32), height: 1 }] : [] }, unconfirmed: { result: [] } }))), { status: 200 });
      }
    }
    return orig(url, init);
  };
  const f = await collectFunds(ctx());
  assert.equal(f.receive?.index, 5, 'index ' + f.receive?.index);
});

