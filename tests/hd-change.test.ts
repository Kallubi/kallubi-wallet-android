/**
 * r4 (Runde 4): HD-Wechselgeld-Adressen. Jede ausgehende Transaktion schickt das Wechselgeld an eine FRISCHE, nie benutzte Adresse der
 * Kette …/1/i (aus dem Seed), nicht zurück an die Sendeadresse. Ohne Netz: ein „Datendienst“ im Speicher (Ledger) beantwortet jede Anfrage ehrlich.
 * Test-Seeds sind öffentliche BIP39-Testvektoren (kein echtes Geld).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P2PKH, PrivateKey, Spend, Transaction } from '@bsv/sdk';
import { DEFAULT_PATH, deriveAddress } from '../src/services/wallet';
import { sendBsv, newSendTicket } from '../src/services/send';
import { clearPending, pendingCount } from '../src/services/pending';
import { HdDeriver, FAMILIES, planImport, scanAll } from '../src/services/restore';
import { classifyTx } from '../src/services/historyCalc';
import { BroadcastUncertainError, fetchAddressesUsed, fetchBalancesBulk } from '../src/services/chain';
import { bumpChange, loadChange, repairChange, sanitizeChangeMap, setChangeBackend } from '../src/services/changeStore';
import { clearFundsSession, collectFunds, ownAddresses } from '../src/services/walletFunds';
import {
  ChangeError, MAX_CHANGE_INDEX, changeBaseFor, changePath, chainView, hdBase, mayHaveBeenBroadcast, nextIndex, pickFresh,
  rederiveAddress, usedMaxFromHits, verifyChangeOutput, type WalletCtx,
} from '../src/services/hdChange';

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BASE = "m/44'/0'/0'";
const ME = deriveAddress(SEED, DEFAULT_PATH, '', 'main');
const OTHER = '189MEqJABnQTih5L5vdk2pKGmvALBdvgp6';
const EVIL = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';
const ctxOf = (path = DEFAULT_PATH, address = ME, passphrase = ''): WalletCtx => ({ mnemonic: SEED, passphrase, path, address, net: 'main' });
const CTX = ctxOf();
const chg = (i: number) => deriveAddress(SEED, changePath(BASE, i), '', 'main');

/* ---------- Ableitung (Testvektoren, identisch zum Desktop) ---------- */
test('Vektoren: …/1/i aus dem Seed (abandon…about), separat gegengeprüft', () => {
  assert.equal(deriveAddress(SEED, "m/44'/0'/0'/0/0", '', 'main'), '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA');
  assert.equal(chg(0), '1J3J6EvPrv8q6AC3VCjWV45Uf3nssNMRtH');
  assert.equal(chg(1), '13vKxXzHXXd8HquAYdpkJoi9ULVXUgfpS5');
  assert.equal(chg(19), '1EKd83gWmFJj4MtsQkZWkxbnLBvLYDKRPc');
  assert.equal(deriveAddress(SEED, "m/44'/236'/0'/1/0", '', 'main'), '125GFsvYsDtyzGkExfsX8DoHuXu2UsMUEZ');
  assert.equal(deriveAddress(SEED, "m/0'/1/0", '', 'main'), '1MseVFBWLkbPeGMpkAsahBujinBq3QjGo4');
  assert.equal(deriveAddress(SEED, "m/44'/0/1/0", '', 'main'), '1GBgeWnJqeAYobmsrfSKCANp9yKUUCRfKH');
  assert.equal(deriveAddress(SEED, "m/44'/145'/0'/1/2", '', 'main'), '1Af595W3Us1EHWB3dyLu5PVwGoKQswMN1Y');
  assert.equal(deriveAddress(SEED, "m/44'/0'/0'/1/0", 'x', 'test'), 'mr5dBNj2GpkhtyZcZf4RjLY9V3iEtNDjqB');
  // Schnelle Ableitung (HdDeriver) und voller Pfad (deriveAddress) ergeben dasselbe
  const v = chainView(CTX)!;
  for (const i of [0, 1, 2, 19, 20, 199]) assert.equal(v.addr(i), chg(i));
  assert.equal(v.chainId, chg(0));
  assert.equal(v.base, BASE);
  const t = chainView({ ...CTX, passphrase: 'x', net: 'test', address: deriveAddress(SEED, DEFAULT_PATH, 'x', 'test') })!;
  assert.equal(t.addr(0), 'mr5dBNj2GpkhtyZcZf4RjLY9V3iEtNDjqB');
});

test('HD-fähig nur bei Seed + Pfad …/<0|1>/<i>; WIF/Kallubi/Einzel/gehärtet → Wechselgeld bleibt an der Sendeadresse', () => {
  assert.equal(hdBase("m/44'/0'/0'/0/0"), BASE);
  assert.equal(hdBase("m/44'/0'/0'/1/7"), BASE);
  assert.equal(hdBase("m/0'/0/5"), "m/0'");
  assert.equal(hdBase("m/44'/0/0/4"), "m/44'/0");
  assert.equal(hdBase("m/44'/0'/0'/2/0"), null);
  assert.equal(hdBase("m/44'/0'/0'/0/0'"), null);
  assert.equal(hdBase('wif'), null);
  assert.equal(hdBase('kallubi'), null);
  assert.equal(hdBase(''), null);
  assert.equal(changeBaseFor({ mnemonic: SEED, path: DEFAULT_PATH }), BASE);
  assert.equal(changeBaseFor({ mnemonic: '', path: DEFAULT_PATH }), null);
  assert.equal(changeBaseFor({ mnemonic: SEED, path: 'wif' }), null);
  assert.equal(changeBaseFor({ mnemonic: SEED, path: 'kallubi' }), null);
  assert.equal(chainView(ctxOf('wif')), null);
  assert.equal(chainView(ctxOf('kallubi')), null);
  assert.equal(changePath(BASE, 3), "m/44'/0'/0'/1/3");
});

test('nextIndex: Zähler, Kette und lokale Merkliste – das Maximum gewinnt; Müll zählt 0', () => {
  assert.equal(nextIndex(0, -1, -1), 0);
  assert.equal(nextIndex(3, -1, -1), 3);
  assert.equal(nextIndex(0, 4, -1), 5);
  assert.equal(nextIndex(2, 1, 6), 7);
  assert.equal(nextIndex(undefined, undefined, undefined), 0);
  assert.equal(nextIndex(-5, NaN, 'x'), 0);
  assert.equal(usedMaxFromHits([{ path: BASE + '/1/3' }, { path: BASE + '/0/9' }, { path: BASE + '/1/11' }], BASE), 11);
  assert.equal(usedMaxFromHits([{ path: BASE + '/0/9' }], BASE), -1);
});

/* ---------- pickFresh ---------- */
function usedFn(used: Set<string>, opts: { omit?: string; fail?: boolean } = {}) {
  return async (addrs: string[]) => {
    if (opts.fail) throw new Error('HTTP 500');
    const m = new Map<string, number>();
    for (const a of addrs) if (a !== opts.omit) m.set(a, used.has(a) ? 1 : 0);
    return m;
  };
}
test('pickFresh: Zähler zurückgesetzt/fehlend → die Kette bestimmt; Lücken; Merkliste; Netzfehler/Unvollständig/Erschöpft werfen', async () => {
  const view = chainView(CTX)!;
  const used = new Set([chg(0), chg(1), chg(2)]);
  assert.equal((await pickFresh({ view, persisted: 0, usedMax: 2, isUsed: usedFn(used) })).index, 3);
  // Zähler zu klein, aber Einzelprüfung der gewählten Adresse überspringt Benutzte
  assert.equal((await pickFresh({ view, persisted: 0, usedMax: -1, isUsed: usedFn(used) })).index, 3);
  // Zähler größer als die Kette: Zähler gewinnt (Absicherung)
  assert.equal((await pickFresh({ view, persisted: 7, usedMax: 2, isUsed: usedFn(used) })).index, 7);
  // Lücke: 0 und 5 benutzt → 6
  assert.equal((await pickFresh({ view, persisted: 0, usedMax: 5, isUsed: usedFn(new Set([chg(0), chg(5)])) })).index, 6);
  // lokale Merkliste (Server kennt die TX noch nicht)
  assert.equal((await pickFresh({ view, persisted: 0, usedMax: -1, isUsed: usedFn(new Set()), hasPending: (a) => a === chg(4) })).index, 5);
  const r = await pickFresh({ view, persisted: 0, usedMax: -1, isUsed: usedFn(new Set()) });
  assert.deepEqual(r, { index: 0, path: changePath(BASE, 0), address: chg(0) });
  await assert.rejects(pickFresh({ view, persisted: 0, usedMax: -1, isUsed: usedFn(new Set(), { fail: true }) }), /500/);
  await assert.rejects(pickFresh({ view, persisted: 0, usedMax: -1, isUsed: usedFn(new Set(), { omit: chg(0) }) }), (e: any) => e instanceof ChangeError && e.code === 'CHANGE_UNKNOWN');
  await assert.rejects(pickFresh({ view, persisted: MAX_CHANGE_INDEX, usedMax: -1, isUsed: usedFn(new Set()) }), (e: any) => e.code === 'CHANGE_EXHAUSTED');
});

/* ---------- Ledger ("Datendienst" im Speicher) ---------- */
type Coin = { tx_hash: string; tx_pos: number; value: number; height: number };
function makeLedger(candidates: string[]) {
  const scripts = new Map(candidates.map((a) => [new P2PKH().lock(a).toHex(), a]));
  const L = {
    utxos: new Map<string, Coin[]>(),
    used: new Map<string, number>(),
    txs: new Map<string, string>(),
    broadcasts: [] as string[],
    mode: 'ok' as 'ok' | 'reject' | 'drop' | 'bad-gateway',
    frozen: null as null | { utxos: Map<string, Coin[]>; used: Map<string, number> },
    fund(address: string, value: number) {
      const tx = new Transaction();
      tx.addInput({ sourceTXID: '11'.repeat(32), sourceOutputIndex: 0, unlockingScript: new P2PKH().lock(PrivateKey.fromRandom().toAddress()), sequence: 0xffffffff });
      tx.addOutput({ lockingScript: new P2PKH().lock(address), satoshis: value });
      const id = tx.id('hex') as string;
      L.txs.set(id, tx.toHex());
      L.utxos.set(address, [...(L.utxos.get(address) ?? []), { tx_hash: id, tx_pos: 0, value, height: 900000 }]);
      L.used.set(address, (L.used.get(address) ?? 0) + 1);
      return id;
    },
    view() { return L.frozen ?? L; },
    sum(address: string) { return (L.utxos.get(address) ?? []).reduce((s, u) => s + u.value, 0); },
    ownedBy(address: string): Coin[] { return L.utxos.get(address) ?? []; },
  };
  const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200 });
  (globalThis as any).fetch = async (url: string, init?: any) => handle(url, init);
  const handle = async (url: string, init?: any): Promise<Response> => {
    const v = L.view();
    const addrs = (): string[] => JSON.parse(init.body).addresses;
    let m: RegExpMatchArray | null;
    if (url.endsWith('/addresses/history/all')) return json(addrs().map((address) => ({ address, confirmed: { result: Array.from({ length: v.used.get(address) ?? 0 }, () => ({ tx_hash: 'aa'.repeat(32), height: 1 })) }, unconfirmed: { result: [] } })));
    if (url.endsWith('/addresses/confirmed/balance')) return json(addrs().map((address) => ({ address, confirmed: (v.utxos.get(address) ?? []).reduce((s, u) => s + u.value, 0) })));
    if (url.endsWith('/addresses/unconfirmed/balance')) return json(addrs().map((address) => ({ address, unconfirmed: 0 })));
    if ((m = url.match(/\/address\/([^/]+)\/unspent\/all/))) return json({ result: v.utxos.get(m[1]) ?? [] });
    if (url.endsWith('/txs/hex')) {
      const ids: string[] = JSON.parse(init.body).txids;
      return json(ids.map((id) => ({ txid: id, hex: L.txs.get(id) })));
    }
    if ((m = url.match(/\/tx\/([0-9a-f]{64})\/hex$/))) return L.txs.has(m[1]) ? new Response(L.txs.get(m[1]), { status: 200 }) : new Response('nf', { status: 404 });
    if (url.endsWith('/tx/raw')) {
      const hex = JSON.parse(init.body).txhex as string;
      L.broadcasts.push(hex);
      if (L.mode === 'reject') return new Response('txn-mempool-conflict', { status: 400 });
      if (L.mode === 'bad-gateway') return new Response('bad gateway', { status: 502 });
      const tx = Transaction.fromHex(hex);
      const id = tx.id('hex') as string;
      if (L.mode === 'drop') return json(id); // Server sagt ok, merkt sich aber nichts (nur für Sonderfälle)
      // Eingänge müssen unausgegeben existieren und Skripte müssen gültig signiert sein
      for (const inp of tx.inputs) {
        const src = L.txs.get(inp.sourceTXID as string);
        const owner = src ? scripts.get(Transaction.fromHex(src).outputs[inp.sourceOutputIndex].lockingScript.toHex()) : undefined;
        const coin = owner ? (L.utxos.get(owner) ?? []).find((c) => c.tx_hash === inp.sourceTXID && c.tx_pos === inp.sourceOutputIndex) : undefined;
        if (!owner || !coin) return new Response('missing-inputs', { status: 400 });
        inp.sourceTransaction = Transaction.fromHex(src!);
      }
      const scriptsOk = tx.inputs.every((inp, idx) => {
        const out = inp.sourceTransaction!.outputs[inp.sourceOutputIndex];
        const others = tx.inputs.filter((_, j) => j !== idx).map((o) => ({ sourceTXID: o.sourceTXID as string, sourceOutputIndex: o.sourceOutputIndex, sequence: o.sequence ?? 0xffffffff, unlockingScript: o.unlockingScript! }));
        return new Spend({
          sourceTXID: inp.sourceTXID as string, sourceOutputIndex: inp.sourceOutputIndex, sourceSatoshis: Number(out.satoshis), lockingScript: out.lockingScript,
          transactionVersion: tx.version, otherInputs: others, inputIndex: idx, unlockingScript: inp.unlockingScript!, outputs: tx.outputs, inputSequence: inp.sequence ?? 0xffffffff, lockTime: tx.lockTime,
        }).validate();
      });
      if (!scriptsOk) return new Response('mandatory-script-verify-flag-failed', { status: 400 });
      for (const inp of tx.inputs) {
        const src = Transaction.fromHex(L.txs.get(inp.sourceTXID as string)!);
        const owner = scripts.get(src.outputs[inp.sourceOutputIndex].lockingScript.toHex())!;
        L.utxos.set(owner, (L.utxos.get(owner) ?? []).filter((c) => !(c.tx_hash === inp.sourceTXID && c.tx_pos === inp.sourceOutputIndex)));
      }
      L.txs.set(id, hex);
      tx.outputs.forEach((o, i) => {
        const a = scripts.get(o.lockingScript.toHex());
        if (!a) return;
        L.utxos.set(a, [...(L.utxos.get(a) ?? []), { tx_hash: id, tx_pos: i, value: Number(o.satoshis), height: 0 }]);
        L.used.set(a, (L.used.get(a) ?? 0) + 1);
      });
      return json(id);
    }
    return new Response('not found', { status: 404 });
  };
  return L;
}
function freshStore() {
  const m = new Map<string, string>();
  setChangeBackend({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) });
  clearFundsSession();
  clearPending();
  return m;
}
const candidates = () => [ME, OTHER, EVIL, ...Array.from({ length: 40 }, (_, i) => chg(i))];
const send = (sats: number, extra: Partial<Parameters<typeof sendBsv>[0]> = {}) =>
  sendBsv({ ticket: newSendTicket(), mnemonic: SEED, fromAddress: ME, path: DEFAULT_PATH, toAddress: OTHER, amountBsv: sats / 1e8, feeSats: 100, recipients: [{ address: OTHER, sats }], ...extra });
const outAddrs = (hex: string) => Transaction.fromHex(hex).outputs.map((o) => candidates().find((a) => new P2PKH().lock(a).toHex() === o.lockingScript.toHex()));

/* ---------- Senden: nie wiederverwendet ---------- */
test('mehrere Sendungen nacheinander: jedes Wechselgeld an eine NEUE Adresse …/1/0, …/1/1, …/1/2 – nie wiederverwendet, nie die Sendeadresse', async () => {
  const store = freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 1_000_000);
  const seenChange: string[] = [];
  for (let i = 0; i < 4; i++) {
    await send(10_000 + i);
    const o = outAddrs(L.broadcasts[i]);
    assert.equal(o[0], OTHER);
    assert.equal(o[1], chg(i), `Sendung ${i}: Wechselgeld an …/1/${i}`);
    assert.notEqual(o[1], ME);
    assert.ok(!seenChange.includes(o[1]!), 'nie wiederverwendet');
    seenChange.push(o[1]!);
    clearPending(); // Server kennt alles (nächste Runde ohne lokale Merkliste)
  }
  // Guthaben: nur das letzte Wechselgeld ist übrig (alle Münzen wurden weitergereicht), Eingänge kamen vom Wechselgeld-Schlüssel (Skript-Prüfung im Ledger)
  const f = await collectFunds(CTX);
  assert.equal(f.sats, 1_000_000 - 4 * 100 - (10_000 + 10_001 + 10_002 + 10_003));
  assert.equal(f.sources.length, 1);
  assert.equal(f.sources[0].address, chg(3));
  // Zähler steht hinter der letzten benutzten Adresse
  assert.equal((await loadChange())[chg(0)], 4);
  assert.ok(store.size >= 1);
});

test('Server hinkt hinterher (kennt die letzte TX noch nicht): die nächste Sendung nimmt trotzdem die nächste Adresse und das lokale Wechselgeld', async () => {
  freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 500_000);
  L.frozen = { utxos: new Map(L.utxos), used: new Map(L.used) }; // Server-Lesestand bleibt alt
  await send(20_000);
  await send(21_000); // Eingang = lokales Wechselgeld aus …/1/0 (Roh-TX aus der Merkliste)
  const a = outAddrs(L.broadcasts[0]);
  const b = outAddrs(L.broadcasts[1]);
  assert.equal(a[1], chg(0));
  assert.equal(b[1], chg(1), 'zweite Sendung → …/1/1 (Zähler/Merkliste, obwohl der Server …/1/0 noch nicht kennt)');
  assert.equal(L.broadcasts.length, 2);
  // Guthaben ist trotz alter Serverdaten richtig
  assert.equal((await collectFunds(CTX)).sats, 500_000 - 200 - 41_000);
});

test('Zähler gelöscht/zurückgesetzt (App-Daten alt): die Kette bestimmt – keine Wiederverwendung', async () => {
  const store = freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 300_000);
  await send(10_000);
  await send(10_001);
  clearPending();
  store.clear(); // Zähler weg
  clearFundsSession(); // neue Sitzung
  await send(10_002);
  const o = outAddrs(L.broadcasts[2]);
  assert.equal(o[1], chg(2), 'Ketten-Historie zeigt …/1/0 und …/1/1 benutzt → …/1/2');
  // Zähler größer als die Kette: gewinnt (z. B. TX gesendet, Server kennt sie noch nicht)
  await bumpChange(chg(0), 9);
  clearPending();
  clearFundsSession();
  await send(10_003);
  assert.equal(outAddrs(L.broadcasts[3])[1], chg(9));
});

test('Zähler: klar abgelehnt = kein Vorrücken · unklar (502, TX unbekannt) = Vorrücken · angenommen = Vorrücken · kein Wechselgeld = kein Vorrücken', async () => {
  freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 400_000);
  L.mode = 'reject';
  await assert.rejects(send(10_000), /Broadcast HTTP 400/);
  assert.equal((await loadChange())[chg(0)] ?? 0, 0, 'abgelehnt → Zähler bleibt');
  assert.equal(pendingCount(), 0);
  L.mode = 'ok';
  await send(10_000); // wieder …/1/0 (nie gesendet, also nie benutzt)
  assert.equal(outAddrs(L.broadcasts[1])[1], chg(0));
  assert.equal((await loadChange())[chg(0)], 1);
  clearPending();
  // unklar: 502 und die TX ist dem Server unbekannt
  L.mode = 'bad-gateway';
  await assert.rejects(send(10_000), (e: any) => e instanceof BroadcastUncertainError);
  assert.equal((await loadChange())[chg(0)], 2, 'unklar → Adresse gilt als möglicherweise benutzt');
  L.mode = 'ok';
  await send(10_000);
  assert.equal(outAddrs(L.broadcasts[L.broadcasts.length - 1])[1], chg(2));
});

test('kein Wechselgeld-Ausgang (Staub fällt der Gebühr zu) → Zähler rückt nicht vor', async () => {
  freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 30_090);
  await send(30_000, { feeSats: 50 }).catch(() => {}); // 40 sats Rest < Staub 55: Gebührabweichung wird ohne expectedFeeSats nicht geprüft
  const tx = Transaction.fromHex(L.broadcasts[0]);
  assert.equal(tx.outputs.length, 1);
  assert.equal((await loadChange())[chg(0)] ?? 0, 0);
});

test('Wechselgeld an eine Empfängeradresse = die eigene Wechselgeld-Adresse → Abbruch vor dem Senden', async () => {
  freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 100_000);
  await assert.rejects(send(10_000, { recipients: [{ address: chg(0), sats: 10_000 }], toAddress: chg(0) }), /Wechselgeld-Adresse/);
  assert.equal(L.broadcasts.length, 0);
});

test('Wechselgeld-Zähler beschädigt (frische Wallet, nie Wechselgeld benutzt): wird gesichert + repariert, das Senden klappt trotzdem (Kette bestimmt)', async () => {
  const store = freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 100_000);
  store.set('kallubi_change_v1', '{kaputt');
  await send(10_000);
  assert.equal(outAddrs(L.broadcasts[0])[1], chg(0));
  assert.equal(store.get('kallubi_change_v1_corrupt_backup'), '{kaputt', 'Original gesichert');
  assert.equal((await loadChange())[chg(0)], 1);
  // Speicher nicht schreibbar + beschädigt → Abbruch, nichts gesendet
  const L2n = L.broadcasts.length;
  clearPending();
  store.set('kallubi_change_v1', '[1]');
  setChangeBackend({ get: async (k) => store.get(k) ?? null, set: async () => { throw new Error('disk full'); } });
  clearFundsSession();
  await assert.rejects(send(10_000), /Zähler/);
  assert.equal(L.broadcasts.length, L2n);
});

test('Wechselgeld-Zähler: nur ERHÖHEN, nur gültige Kennungen/Zahlen, begrenzt', async () => {
  const store = freshStore();
  await bumpChange(chg(0), 5);
  await bumpChange(chg(0), 3);
  assert.equal((await loadChange())[chg(0)], 5);
  await assert.rejects(bumpChange('x', 1));
  await assert.rejects(bumpChange(chg(0), -1));
  await assert.rejects(bumpChange(chg(0), MAX_CHANGE_INDEX + 1));
  await assert.rejects(bumpChange(chg(0), 1.5));
  assert.deepEqual(sanitizeChangeMap({ [chg(0)]: 4, bad: 3, [chg(1)]: -2, [chg(2)]: 1e9, [chg(3)]: '7' }), { [chg(0)]: 4 });
  assert.throws(() => sanitizeChangeMap([1, 2]));
  // gleichzeitige Erhöhungen überschreiben sich nicht
  await Promise.all([bumpChange(chg(1), 2), bumpChange(chg(2), 8), bumpChange(chg(1), 4)]);
  const m = await loadChange();
  assert.equal(m[chg(1)], 4);
  assert.equal(m[chg(2)], 8);
  assert.equal(m[chg(0)], 5);
  assert.ok(store.size >= 1);
});

/* ---------- Wiederherstellen findet Wechselgeld-Guthaben ---------- */
test('Wiederherstellung: Guthaben NUR auf …/1/3 wird gefunden (Gap-Suche), als Empfangs-Eintrag …/0/0 importiert, Guthaben stimmt', async () => {
  freshStore();
  const L = makeLedger(candidates());
  L.fund(chg(3), 77_000);
  const d = new HdDeriver(SEED, '', 'main');
  const res = await scanAll({
    mnemonic: SEED, net: 'main', isUsed: fetchAddressesUsed, getBalances: fetchBalancesBulk, families: [FAMILIES[0]],
  });
  assert.deepEqual(res.hits.map((h) => h.path), [changePath(BASE, 3)]);
  assert.equal(res.hits[0].sats, 77_000);
  const plan = planImport(res.hits, 'main', SEED, '');
  assert.equal(plan.paths.length, 1);
  assert.equal(plan.paths[0].path, "m/44'/0'/0'/0/0");
  assert.equal(plan.paths[0].address, d.address("m/44'/0'/0'/0/0"));
  assert.equal(plan.totalSats, 77_000); // r22: Summe aller Funde; der Fund selbst steht in knownPaths
  assert.deepEqual(plan.knownPaths, [changePath(BASE, 3)]);
  // Die importierte Wallet zeigt das Guthaben (Zähler leer – die Kette entscheidet) und kann es ausgeben
  const ctx = ctxOf("m/44'/0'/0'/0/0", plan.paths[0].address);
  const f = await collectFunds(ctx);
  assert.equal(f.sats, 77_000);
  assert.equal(f.sources[0].address, chg(3));
  clearFundsSession();
  await sendBsv({ ticket: newSendTicket(), mnemonic: SEED, fromAddress: plan.paths[0].address, path: ctx.path, toAddress: OTHER, amountBsv: 0.0003, feeSats: 100, recipients: [{ address: OTHER, sats: 30_000 }] });
  const o = outAddrs(L.broadcasts[0]);
  assert.equal(o[1], chg(4), 'nächste frische Wechselgeld-Adresse hinter dem Fund');
  assert.equal(L.sum(chg(4)), 77_000 - 30_000 - 100);
});

test('Wiederherstellung: Empfang UND Wechselgeld in einem Konto → ein Eintrag, Summe stimmt; Wechselgeld-Kette wird nie zur eigenen Wallet', () => {
  const d = new HdDeriver(SEED, '', 'main');
  const hit = (p: string, sats: number, txCount = 1) => ({ path: p, address: d.address(p), family: 'bip44-0', label: 'x', txCount, sats });
  const plan = planImport([hit("m/44'/0'/0'/0/0", 1000), hit("m/44'/0'/0'/1/2", 500), hit("m/44'/0'/0'/1/5", 250)], 'main', SEED, '');
  assert.equal(plan.paths.length, 1);
  assert.equal(plan.paths[0].path, "m/44'/0'/0'/0/0");
  assert.equal(plan.totalSats, 1750); // r22: Summe aller Funde, Wechselgeld als knownPaths gemerkt
  assert.deepEqual(plan.knownPaths.sort(), ["m/44'/0'/0'/1/2", "m/44'/0'/0'/1/5"]);
  // nur benutzt, leer: Eintrag …/0/0 statt einer Wechselgeld-Adresse
  const p2 = planImport([hit("m/44'/0'/0'/1/2", 0, 3)], 'main', SEED, '');
  assert.equal(p2.paths[0].path, "m/44'/0'/0'/0/0");
});

test('Guthaben, Wechselgeld UND Empfangsadresse: Münzen von beiden Adressen werden zusammen ausgegeben (je Eingang der richtige Schlüssel)', async () => {
  freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 20_000);
  L.fund(chg(0), 30_000);
  L.fund(chg(2), 40_000); // Lücke bei …/1/1
  const f = await collectFunds(CTX);
  assert.equal(f.sats, 90_000);
  assert.equal(f.sources.length, 3);
  await send(80_000); // braucht alle drei Münzen
  const tx = Transaction.fromHex(L.broadcasts[0]);
  assert.equal(tx.inputs.length, 3);
  const o = outAddrs(L.broadcasts[0]);
  assert.equal(o[1], chg(3), 'hinter dem höchsten benutzten Index');
  assert.equal(L.sum(chg(3)), 90_000 - 80_000 - 100);
});

/* ---------- Prüfung der fertigen Transaktion ---------- */
function buildTx(outs: { address: string; sats: number }[]): string {
  const tx = new Transaction();
  tx.addInput({ sourceTXID: '22'.repeat(32), sourceOutputIndex: 0, unlockingScript: new P2PKH().lock(OTHER), sequence: 0xffffffff });
  for (const o of outs) tx.addOutput({ lockingScript: new P2PKH().lock(o.address), satoshis: o.sats });
  return tx.toHex();
}
test('Prüfung der gebauten TX lehnt FREMDES Wechselgeld ab (Adresse, Betrag, Stelle, Empfänger, Neuableitung)', () => {
  const re = rederiveAddress(CTX);
  const good = { rederive: re, path: changePath(BASE, 0), address: chg(0), recipientCount: 1, changeSats: 5000 };
  assert.equal(verifyChangeOutput(buildTx([{ address: OTHER, sats: 1000 }, { address: chg(0), sats: 5000 }]), good), true);
  const bad = (hex: string, o = good) => assert.throws(() => verifyChangeOutput(hex, o), (e: any) => e instanceof ChangeError && e.code === 'CHANGE_VERIFY');
  bad(buildTx([{ address: OTHER, sats: 1000 }, { address: EVIL, sats: 5000 }])); // fremde Adresse
  bad(buildTx([{ address: OTHER, sats: 1000 }, { address: ME, sats: 5000 }])); // zurück an die Sendeadresse
  bad(buildTx([{ address: OTHER, sats: 1000 }, { address: chg(1), sats: 5000 }])); // andere eigene Adresse
  bad(buildTx([{ address: OTHER, sats: 1000 }, { address: chg(0), sats: 4999 }])); // falscher Betrag
  bad(buildTx([{ address: OTHER, sats: 1000 }])); // Wechselgeld fehlt
  bad(buildTx([{ address: chg(0), sats: 5000 }, { address: OTHER, sats: 1000 }])); // vertauscht
  bad(buildTx([{ address: OTHER, sats: 1000 }, { address: chg(0), sats: 5000 }, { address: EVIL, sats: 1 }])); // Zusatz-Ausgang
  bad(buildTx([{ address: chg(0), sats: 1000 }, { address: chg(0), sats: 5000 }])); // Empfänger = eigene Wechselgeld-Adresse
  bad('zz'); // unlesbar
  // die Neuableitung widerspricht der gewählten Adresse (Ableitungsfehler/Manipulation)
  bad(buildTx([{ address: OTHER, sats: 1000 }, { address: EVIL, sats: 5000 }]), { ...good, address: EVIL });
  bad(buildTx([{ address: OTHER, sats: 1000 }, { address: chg(0), sats: 5000 }]), { ...good, rederive: () => EVIL });
  // ohne Wechselgeld darf es keinen Zusatz-Ausgang geben
  assert.equal(verifyChangeOutput(buildTx([{ address: OTHER, sats: 1000 }]), { ...good, changeSats: 0 }), true);
  bad(buildTx([{ address: OTHER, sats: 1000 }, { address: EVIL, sats: 1000 }]), { ...good, changeSats: 0 });
});

/* ---------- Einzelschlüssel / ohne Seed-Kette: Wechselgeld bleibt an der Sendeadresse (dokumentiert) ---------- */
test('Kallubi-Pfad und gehärtete/Kette-2-Pfade: Wechselgeld bleibt an der Sendeadresse', async () => {
  freshStore();
  const KA = deriveAddress(SEED, 'kallubi', '', 'main');
  const L = makeLedger([KA, OTHER, ME]);
  L.fund(KA, 100_000);
  await sendBsv({ ticket: newSendTicket(), mnemonic: SEED, fromAddress: KA, path: 'kallubi', toAddress: OTHER, amountBsv: 0.0001, feeSats: 100, recipients: [{ address: OTHER, sats: 10_000 }] });
  const tx = Transaction.fromHex(L.broadcasts[0]);
  assert.equal(tx.outputs.length, 2);
  assert.equal(tx.outputs[1].lockingScript.toHex(), new P2PKH().lock(KA).toHex());
  // 1.0.5: Kallubi wallets rotate their RECEIVE address onto m/44'/0'/0'/0/i (KA used → /0/0 shown); change stays at KA
  assert.deepEqual(await ownAddresses(ctxOf('kallubi', KA)), [KA, deriveAddress(SEED, "m/44'/0'/0'/0/0", '', 'main')]);
  assert.equal(chainView(ctxOf("m/44'/0'/0'/2/0")), null);
});

/* ---------- Verlauf mit Wechselgeld-Adressen ---------- */
test('Verlauf: eine Sendung mit Wechselgeld auf der Wechselgeld-Kette ist ein Ausgang (Betrag an andere, Wechselgeld getrennt) – ohne Wechselgeld-Adressen wäre sie falsch', () => {
  const tx = {
    vin: [{ txid: 'aa'.repeat(32), vout: 0, prevout: { value: 0.001, scriptPubKey: { addresses: [ME] } } }],
    vout: [{ value: 0.0003, scriptPubKey: { addresses: [OTHER] } }, { value: 0.00069, scriptPubKey: { addresses: [chg(0)] } }],
  };
  const withChain = classifyTx(tx, [ME, chg(0)], () => undefined);
  assert.equal(withChain.direction, 'out');
  assert.equal(withChain.valueSats, 30_000);
  assert.equal(withChain.changeSats, 69_000);
  assert.equal(withChain.feeSats, 1000);
  // Einzeladresse (alt) funktioniert unverändert
  assert.equal(classifyTx(tx, ME, () => undefined).valueSats, 99_000);
  // Eingang aus der Wechselgeld-Adresse (Folgesendung) ist ein Ausgang
  const tx2 = { vin: [{ txid: 'bb'.repeat(32), vout: 1, prevout: { value: 0.00069, scriptPubKey: { addresses: [chg(0)] } } }], vout: [{ value: 0.0005, scriptPubKey: { addresses: [OTHER] } }, { value: 0.00018, scriptPubKey: { addresses: [chg(1)] } }] };
  const c2 = classifyTx(tx2, new Set([ME, chg(0), chg(1)]), () => undefined);
  assert.equal(c2.direction, 'out');
  assert.equal(c2.valueSats, 50_000);
  assert.equal(c2.changeSats, 18_000);
});

test('mayHaveBeenBroadcast: nur eine KLARE Ablehnung (HTTP 4xx außer 429/408) heißt „nie gesendet“', () => {
  assert.equal(mayHaveBeenBroadcast(new Error('Broadcast HTTP 400: txn-mempool-conflict')), false);
  assert.equal(mayHaveBeenBroadcast(new Error('Broadcast HTTP 422: dust')), false);
  assert.equal(mayHaveBeenBroadcast(new Error('Broadcast HTTP 502: x')), true);
  assert.equal(mayHaveBeenBroadcast(new Error('Broadcast HTTP 429: x')), true);
  assert.equal(mayHaveBeenBroadcast(new BroadcastUncertainError('ab'.repeat(32))), true);
  assert.equal(mayHaveBeenBroadcast(new Error('Broadcast-Antwort passt nicht zur Transaktion – bitte in der Historie prüfen')), true);
  assert.equal(mayHaveBeenBroadcast(new Error('Network request failed')), true);
});

test('zwei gleichzeitige Sendungen (Doppeltipp): nacheinander ausgeführt, verschiedene Wechselgeld-Adressen, keine doppelt ausgegebene Münze', async () => {
  freshStore();
  const L = makeLedger(candidates());
  L.fund(ME, 400_000);
  L.frozen = { utxos: new Map(L.utxos), used: new Map(L.used) }; // Server hinkt: nur lokale Merkliste + Zähler schützen
  const [a, b] = await Promise.all([send(10_000), send(11_000)]);
  assert.notEqual(a.txid, b.txid);
  const o1 = outAddrs(L.broadcasts[0]);
  const o2 = outAddrs(L.broadcasts[1]);
  assert.equal(o1[1], chg(0));
  assert.equal(o2[1], chg(1));
  assert.equal((await collectFunds(CTX)).sats, 400_000 - 21_000 - 200);
});

test('Parität mit dem Original-Desktop-Code: alle Wechselgeld-Zeilen (…/1/i) der Desktop-Vektoren ergeben über chainView/rederive dieselbe Adresse', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const V = require('./vectors/desktop-1.0.3.json');
  let n = 0;
  for (const c of V.cases) {
    for (const r of c.rows) {
      const base = hdBase(r.path);
      if (!base || !r.path.startsWith(base + '/1/')) continue;
      const i = Number(r.path.slice((base + '/1/').length));
      const ctx: WalletCtx = { mnemonic: c.mnemonic, passphrase: c.passphrase, path: base + '/0/0', address: 'x', net: 'main' };
      const v = chainView(ctx)!;
      assert.equal(v.addr(i), r.main, r.path);
      assert.equal(rederiveAddress(ctx)(r.path), r.main, r.path);
      n++;
    }
  }
  assert.ok(n >= 30, 'geprüfte Wechselgeld-Zeilen: ' + n);
});
