/**
 * r2: Release-Fehler 1–3 durchgespielt (ohne Netz, Server wird simuliert):
 *  1 Guthaben direkt nach dem Senden = alt − Betrag − Gebühr
 *  2 Verlauf: eigener Versand = Ausgang, Gebühr getrennt, Wechselgeld nicht als Betrag
 *  3 Gebühr der gebauten TX = angezeigte Gebühr, sonst wird NICHT gesendet
 * Test-Seed ist der öffentliche BIP39-Testvektor (kein echtes Geld).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P2PKH, PrivateKey, Transaction } from '@bsv/sdk';
import { deriveAddress, DEFAULT_PATH } from '../src/services/wallet';
import { FeeChangedError, finalizeChange, sendBsv, newSendTicket } from '../src/services/send';
import { fetchAddressHistory } from '../src/services/chain';
import { collectFunds, ownAddresses, clearFundsSession } from '../src/services/walletFunds';
import { setChangeBackend } from '../src/services/changeStore';
import { changePath, type WalletCtx } from '../src/services/hdChange';
import { clearPending } from '../src/services/pending';
import { balanceAfterSend, createLatestGuard } from '../src/services/balance';
import { classifyTx } from '../src/services/historyCalc';

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const ME = deriveAddress(SEED, DEFAULT_PATH);
const OTHER = '189MEqJABnQTih5L5vdk2pKGmvALBdvgp6';
const CTX: WalletCtx = { mnemonic: SEED, passphrase: '', path: DEFAULT_PATH, address: ME, net: 'main' };
const CHG0 = deriveAddress(SEED, changePath("m/44'/0'/0'", 0)); // Wechselgeld-Platz …/1/0
function freshStore() {
  const m = new Map<string, string>();
  setChangeBackend({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) });
  clearFundsSession();
}

function fakeSource(valueSats: number): { txid: string; hex: string } {
  const tx = new Transaction();
  tx.addInput({ sourceTXID: '11'.repeat(32), sourceOutputIndex: 0, unlockingScript: new P2PKH().lock(PrivateKey.fromRandom().toAddress()), sequence: 0xffffffff });
  tx.addOutput({ lockingScript: new P2PKH().lock(ME), satoshis: valueSats });
  return { txid: tx.id('hex') as string, hex: tx.toHex() };
}

function mockServer(sources: { txid: string; hex: string; value: number }[]) {
  const calls = { broadcast: 0, urls: [] as string[], lastHex: '' };
  (globalThis as any).fetch = async (url: string, init?: any) => {
    calls.urls.push(url);
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200 });
    // r4 (Runde 4): ehrlicher Datendienst – jede angefragte Adresse wird beantwortet (nur ME hat Münzen/keine Historie)
    const reqAddrs = (): string[] => JSON.parse(init.body).addresses;
    const mySats = sources.reduce((a, x) => a + x.value, 0);
    if (url.endsWith('/addresses/history/all')) return json(reqAddrs().map((address) => ({ address, confirmed: { result: [] }, unconfirmed: { result: [] } })));
    if (url.endsWith('/addresses/confirmed/balance')) return json(reqAddrs().map((address) => ({ address, confirmed: address === ME ? mySats : 0 })));
    if (url.endsWith('/addresses/unconfirmed/balance')) return json(reqAddrs().map((address) => ({ address, unconfirmed: 0 })));
    if (url.includes('/unspent/all') && !url.includes(`/address/${ME}/`)) return json({ result: [] });
    if (url.includes('/unspent/all')) return json({ result: sources.map((s) => ({ tx_hash: s.txid, tx_pos: 0, value: s.value, height: 900000 })) });
    if (url.endsWith('/txs/hex')) {
      const ids: string[] = JSON.parse(init.body).txids;
      return json(ids.map((id) => ({ txid: id, hex: sources.find((s) => s.txid === id)?.hex })));
    }
    if (url.includes('/history')) return json({ result: [] });
    // 1.0.5: the own node's bulk routes (POST /addresses/used|balance|unspent) are not a broadcast. This mock plays
    // "own node unavailable" (404) so the wallet takes its normal fallback; only a real broadcast URL counts.
    if (url.includes('/addresses/')) return new Response('not found', { status: 404 });
    if (url.endsWith('/tx/raw') || url.includes('broadcast') || init?.method === 'POST') {
      calls.broadcast++;
      const hex = JSON.parse(init.body).txhex;
      calls.lastHex = hex;
      const id = Transaction.fromHex(hex).id('hex');
      // eigener Node antwortet {txid}, WhatsOnChain mit "txid"
      return new Response(JSON.stringify(url.endsWith('/tx/raw') ? id : { txid: id }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  return calls;
}

test('Fehler 1+2: Guthaben und Verlauf stimmen direkt nach dem Senden', async () => {
  clearPending();
  freshStore();
  const a = fakeSource(100_000);
  const b = fakeSource(50_000);
  const calls = mockServer([{ ...a, value: 100_000 }, { ...b, value: 50_000 }]);
  const before = (await collectFunds(CTX)).sats;
  assert.equal(before, 150_000);
  const res = await sendBsv({ ticket: newSendTicket(),
    mnemonic: SEED, fromAddress: ME, path: DEFAULT_PATH, toAddress: OTHER, amountBsv: 0.0003,
    feeSats: 50, expectedFeeSats: 50, recipients: [{ address: OTHER, sats: 30_000 }],
  });
  assert.equal(calls.broadcast, 1);
  assert.equal(res.feeSats, 50);
  assert.equal(res.totalSats, 30_050);
  // Sofort-Anzeige in der App
  assert.equal(balanceAfterSend(before, res.totalSats), 119_950);
  // Server kennt die neue TX noch NICHT (liefert alte UTXOs) – trotzdem stimmt das Guthaben
  assert.equal((await collectFunds(CTX)).sats, 119_950);
  // r4 (Runde 4): das Wechselgeld liegt an der FRISCHEN Adresse …/1/0, nicht an der Sendeadresse
  const sent = Transaction.fromHex(calls.lastHex);
  assert.equal(sent.outputs.length, 2);
  assert.equal(sent.outputs[1].lockingScript.toHex(), new P2PKH().lock(CHG0).toHex());
  assert.deepEqual((await ownAddresses(CTX)).slice(0, 2), [ME, CHG0]);
  // Verlauf: eigene TX sofort als Ausgang mit Gebühr getrennt
  const h = await fetchAddressHistory(ME, (await ownAddresses(CTX)).slice(1));
  assert.equal(h[0].txid, res.txid);
  assert.equal(h[0].direction, 'out');
  assert.equal(h[0].valueSats, 30_000);
  assert.equal(h[0].feeSats, 50);
  assert.equal(h[0].changeSats, 69_950);
  clearPending();
});

test('Fehler 3: abweichende Gebühr → nichts gesendet', async () => {
  clearPending();
  freshStore();
  const a = fakeSource(30_090);
  const calls = mockServer([{ ...a, value: 30_090 }]);
  // Rest nach 30 000 + 50 = 40 sats < Staubgrenze 55 → echte Gebühr wäre 90, angezeigt waren 50
  await assert.rejects(
    sendBsv({ ticket: newSendTicket(), mnemonic: SEED, fromAddress: ME, path: DEFAULT_PATH, toAddress: OTHER, amountBsv: 0.0003,
      feeSats: 50, expectedFeeSats: 50, recipients: [{ address: OTHER, sats: 30_000 }] }),
    (e: any) => e instanceof FeeChangedError && e.expected === 50 && e.actual === 90
  );
  assert.equal(calls.broadcast, 0);
  clearPending();
});

test('finalizeChange: Staub fällt der Gebühr zu, sonst exakt', () => {
  assert.deepEqual(finalizeChange(100_000, 30_000, 50), { change: 69_950, fee: 50 });
  assert.deepEqual(finalizeChange(30_090, 30_000, 50), { change: 0, fee: 90 });
  assert.deepEqual(finalizeChange(30_300, 30_000, 50), { change: 250, fee: 50 }); // 250 ≥ 55 → Wechselgeld
  assert.throws(() => finalizeChange(1000, 990, 50));
});

test('Guthaben: nur die neueste Abfrage zählt', () => {
  const g = createLatestGuard();
  const first = g.next();
  const second = g.next();
  assert.equal(g.isLatest(first), false);
  assert.equal(g.isLatest(second), true);
  assert.equal(balanceAfterSend(null, 100), null);
  assert.equal(balanceAfterSend(500, 600), 0);
});

test('Verlauf: Eingang, Ausgang, an mich selbst, unbekannt', () => {
  const out = (addr: string, bsv: number) => ({ value: bsv, scriptPubKey: { addresses: [addr] } });
  const prev = new Map<string, any>([['aa'.repeat(32), { vout: [out(ME, 0.001)] }], ['bb'.repeat(32), { vout: [out(OTHER, 0.002)] }]]);
  const look = (t: string, v: number) => prev.get(t)?.vout?.[v];
  // Ausgang: 0.001 eigen rein, 0.0003 an andere, 0.0006995 Wechselgeld → Gebühr 50 sats
  const sendTx = { vin: [{ txid: 'aa'.repeat(32), vout: 0 }], vout: [out(OTHER, 0.0003), out(ME, 0.0006995)] };
  assert.deepEqual(classifyTx(sendTx, ME, look), { direction: 'out', valueSats: 30_000, feeSats: 50, changeSats: 69_950, complete: true });
  // Eingang von fremd
  const inTx = { vin: [{ txid: 'bb'.repeat(32), vout: 0 }], vout: [out(ME, 0.0019), out(OTHER, 0.0000995)] };
  const c = classifyTx(inTx, ME, look);
  assert.equal(c.direction, 'in');
  assert.equal(c.valueSats, 190_000);
  // an mich selbst (Konsolidieren)
  const self = { vin: [{ txid: 'aa'.repeat(32), vout: 0 }], vout: [out(ME, 0.0009995)] };
  assert.equal(classifyTx(self, ME, look).direction, 'self');
  assert.equal(classifyTx(self, ME, look).feeSats, 50);
  // Eingänge unbekannt + Ausgang an mich → NICHT als Eingang raten (alter Fehler)
  const unknown = { vin: [{ txid: 'cc'.repeat(32), vout: 0 }], vout: [out(OTHER, 0.0003), out(ME, 0.0006995)] };
  assert.equal(classifyTx(unknown, ME, look).direction, 'unknown');
  // prevout direkt mitgeliefert
  const withPrev = { vin: [{ prevout: out(ME, 0.001) }], vout: [out(OTHER, 0.0009)] };
  assert.equal(classifyTx(withPrev, ME, look).feeSats, 10_000);
});
