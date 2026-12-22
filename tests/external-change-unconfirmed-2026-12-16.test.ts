/**
 * 16.12.2026: Extern gesendete TX (gleicher Seed, nicht diese App) legt unbestätigtes Wechselgeld
 * auf die nächste Wechselgeld-Adresse. Die Sitzung hat die Kette schon durchsucht.
 * Saldo muss das Wechselgeld mitzählen, Verlauf muss die Adresse als eigen kennen.
 * Test-Seed ist der öffentliche BIP39-Testvektor.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P2PKH, PrivateKey, Transaction } from '@bsv/sdk';
import { DEFAULT_PATH, deriveAddress } from '../src/services/wallet';
import { changePath, chainView, type WalletCtx } from '../src/services/hdChange';
import { clearFundsSession, collectFunds, ownAddresses, noteChangeUsed } from '../src/services/walletFunds';
import { setChangeBackend } from '../src/services/changeStore';
import { clearPending } from '../src/services/pending';
import { setActiveNetwork } from '../src/services/network';
import { classifyTx } from '../src/services/historyCalc';
import { fetchAddressHistory } from '../src/services/chain';

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const ME = deriveAddress(SEED, DEFAULT_PATH, '', 'main');
const CTX: WalletCtx = { mnemonic: SEED, passphrase: '', path: DEFAULT_PATH, address: ME, net: 'main' };
const chg = (i: number) => deriveAddress(SEED, changePath("m/44'/0'/0'", i), '', 'main');
const OTHER = '189MEqJABnQTih5L5vdk2pKGmvALBdvgp6';

function freshStore() {
  const m = new Map<string, string>();
  setChangeBackend({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) });
  setActiveNetwork('main');
  clearPending();
  clearFundsSession();
}

type Coin = { tx_hash: string; tx_pos: number; value: number; height: number };

function ledger() {
  const utxos = new Map<string, Coin[]>();
  const used = new Set<string>();
  const hist = new Map<string, { tx_hash: string; height: number }[]>();
  const txs = new Map<string, any>();
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200 });
  (globalThis as any).fetch = async (url: string, init?: any): Promise<Response> => {
    if (!url.includes('whatsonchain')) return new Response('nf', { status: 404 });
    const addrs = (): string[] => JSON.parse(init.body).addresses;
    if (url.endsWith('/addresses/history/all')) {
      return json(addrs().map((address) => ({
        address,
        confirmed: { result: [] },
        unconfirmed: { result: used.has(address) ? [{ tx_hash: 'aa'.repeat(32), height: 0 }] : [] },
      })));
    }
    if (url.endsWith('/addresses/confirmed/balance')) {
      return json(addrs().map((address) => ({ address, confirmed: (utxos.get(address) ?? []).filter((u) => u.height > 0).reduce((s, u) => s + u.value, 0) })));
    }
    if (url.endsWith('/addresses/unconfirmed/balance')) {
      return json(addrs().map((address) => ({ address, unconfirmed: (utxos.get(address) ?? []).filter((u) => u.height <= 0).reduce((s, u) => s + u.value, 0) })));
    }
    if (url.endsWith('/addresses/unspent/all')) {
      return json(addrs().map((address) => ({ address, unspent: utxos.get(address) ?? [] })));
    }
    const um = url.match(/\/address\/([^/]+)\/unspent\/all/);
    if (um) return json({ result: utxos.get(um[1]!) ?? [] });
    const hm = url.match(/\/address\/([^/]+)\/(unconfirmed|confirmed)\/history/);
    if (hm) {
      const list = hist.get(hm[1]!) ?? [];
      const wantUnc = hm[2] === 'unconfirmed';
      return json(list.filter((h) => (h.height <= 0) === wantUnc));
    }
    if (url.endsWith('/txs/hex') || url.includes('/txs')) {
      const ids: string[] = JSON.parse(init.body).txids;
      return json(ids.map((txid) => ({ txid, hex: txs.get(txid) ?? null })).filter((x) => x.hex));
    }
    const tm = url.match(/\/tx\/([0-9a-f]{64})\/hex/);
    if (tm) {
      const hex = txs.get(tm[1]!);
      return hex ? new Response(hex, { status: 200 }) : new Response('nf', { status: 404 });
    }
    return new Response('nf', { status: 404 });
  };
  return { utxos, used, hist, txs };
}

test('externes unbestätigtes Wechselgeld zählt im Saldo und gilt im Verlauf als eigen, ohne Sperren', async () => {
  freshStore();
  const L = ledger();
  // Sitzung durchsucht die Wechselgeld-Kette, bevor die externe Sendung da ist.
  const before = await collectFunds(CTX);
  assert.equal(before.sats, 0);

  // Externe Sendung: 1000 an fremd, 300 Wechselgeld an …/1/0, unbestätigt. Kein noteChangeUsed dieser App.
  const spendTx = new Transaction();
  spendTx.addInput({ sourceTXID: '22'.repeat(32), sourceOutputIndex: 0, unlockingScript: new P2PKH().lock(PrivateKey.fromRandom().toAddress()), sequence: 0xffffffff });
  spendTx.addOutput({ lockingScript: new P2PKH().lock(OTHER), satoshis: 1000 });
  spendTx.addOutput({ lockingScript: new P2PKH().lock(chg(0)), satoshis: 300 });
  const txid = spendTx.id('hex') as string;
  L.utxos.set(chg(0), [{ tx_hash: txid, tx_pos: 1, value: 300, height: 0 }]);
  L.used.add(chg(0));
  L.hist.set(ME, [{ tx_hash: txid, height: 0 }]);
  L.txs.set(txid, spendTx.toHex());

  const after = await collectFunds(CTX);
  assert.equal(after.sats, 300, 'neues unbestätigtes Wechselgeld muss im Saldo zählen');
  const own = await ownAddresses(CTX);
  assert.ok(own.includes(chg(0)), 'Wechselgeld-Adresse muss im Verlauf als eigen gelten');

  const cls = classifyTx(
    {
      txid,
      vout: [
        { value: 0.00001, scriptPubKey: { addresses: [OTHER] } },
        { value: 0.000003, scriptPubKey: { addresses: [chg(0)] } },
      ],
      vin: [{ txid: '22'.repeat(32), vout: 0, prevout: { value: 0.0000135, scriptPubKey: { addresses: [ME] } } }],
    },
    own,
    () => undefined,
  );
  assert.equal(cls.direction, 'out');
  assert.equal(cls.valueSats, 1000, 'Ausgang ist nur der Betrag an fremd, nicht das Wechselgeld');
  assert.equal(cls.changeSats, 300);
});

test('eigene Sendung merkt das Wechselgeld weiterhin über den Zähler', async () => {
  freshStore();
  ledger();
  await collectFunds(CTX);
  const view = chainView(CTX)!;
  await noteChangeUsed(view.chainId, 0);
  const own = await ownAddresses(CTX);
  assert.ok(own.includes(chg(0)));
});
