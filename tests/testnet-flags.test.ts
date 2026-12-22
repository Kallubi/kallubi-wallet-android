/**
 * r3 – Testnet (Mainnet/Testnet-Wahl wie Desktop), Feature-Flags, Node-Sync-Prüfung, Sende-Weg.
 * Läuft ohne Netzwerk (fetch wird nachgebaut).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { P2PKH, Transaction, UnlockingScript, Utils } from '@bsv/sdk';
import { deriveAddress } from '../src/services/wallet';
import {
  addressNetwork, dataApiBase, getNetwork, isValidAddressFor, netKey, sdkNetName, setActiveNetwork, txExplorerUrl, walletNet, walletsForNet,
} from '../src/services/network';
import { isValidAddress, validateRecipients, verifySourceUtxo } from '../src/services/send';
import { parseContacts } from '../src/services/addressbook';
import { trMsg } from '../src/i18n/errors';
import { FEATURES, swapEnabled, testnetEnabled } from '../src/config/features';
import { _resetNodeCache, getSyncStatus, isSynced, sendRawViaNode, txidFromBroadcastResponse } from '../src/services/node';
import { broadcastTx, fetchBsvUsdPrice, localTxid } from '../src/services/chain';
import { desktopFile } from './_desktop';

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const P = "m/44'/0'/0'/0/0";
const root = path.resolve(__dirname, '..');

async function withNet<T>(n: 'main' | 'test', fn: () => T | Promise<T>): Promise<T> {
  const old = getNetwork();
  setActiveNetwork(n);
  try { return await fn(); } finally { setActiveNetwork(old); }
}

/* ------------------------------ Testnet ------------------------------ */

test('Testnet: Ableitung = gleicher Schlüssel, Testnet-Präfix 0x6f (m…/n…), Mainnet unverändert', () => {
  const main = deriveAddress(ABANDON, P);
  assert.equal(main, '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA');
  const test = deriveAddress(ABANDON, P, '', 'test');
  assert.match(test, /^[mn][1-9A-HJ-NP-Za-km-z]{25,34}$/);
  const a = Utils.fromBase58Check(main), b = Utils.fromBase58Check(test);
  assert.deepEqual(a.data, b.data); // gleicher Hash160 = gleicher Schlüssel
  assert.deepEqual(a.prefix, [0x00]);
  assert.deepEqual(b.prefix, [0x6f]);
  // Kallubi-Modus und WIF ebenso
  assert.match(deriveAddress(ABANDON, 'kallubi', '', 'test'), /^[mn]/);
  assert.equal(deriveAddress(ABANDON, 'kallubi'), '189MEqJABnQTih5L5vdk2pKGmvALBdvgp6');
});

test('Testnet: aktives Netz steuert deriveAddress / isValidAddress / Datendienst / Explorer / Kurs', async () => {
  const main = deriveAddress(ABANDON, P);
  const test = deriveAddress(ABANDON, P, '', 'test');
  assert.equal(getNetwork(), 'main'); // Standard
  assert.ok(isValidAddress(main) && !isValidAddress(test));
  assert.equal(dataApiBase(), 'https://api.whatsonchain.com/v1/bsv/main');
  assert.ok(txExplorerUrl('ab'.repeat(32)).startsWith('https://kallubi-bsv-explorer.de/?tx='));
  await withNet('test', async () => {
    assert.equal(deriveAddress(ABANDON, P), test);
    assert.ok(isValidAddress(test) && !isValidAddress(main));
    assert.equal(dataApiBase(), 'https://api.whatsonchain.com/v1/bsv/test');
    assert.ok(txExplorerUrl('ab'.repeat(32)).startsWith('https://test.'));
    assert.equal(await fetchBsvUsdPrice(), null); // Testnet-Coins haben keinen Kurs (kein Netzzugriff)
  });
  assert.equal(getNetwork(), 'main');
  assert.equal(sdkNetName('test'), 'testnet');
  assert.equal(netKey('testnet'), 'test');
  assert.equal(netKey(undefined), 'main');
});

test('Testnet: Adresse des falschen Netzes wird beim Senden mit klarer Meldung abgelehnt', async () => {
  const main = deriveAddress(ABANDON, P);
  const test = deriveAddress(ABANDON, "m/44'/0'/0'/0/1", '', 'test');
  assert.equal(addressNetwork(main), 'main');
  assert.equal(addressNetwork(test), 'test');
  assert.equal(addressNetwork('1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabX'), null); // kaputte Prüfsumme
  assert.throws(() => validateRecipients([{ address: test, sats: 1000 }]), /anderen Netz \(Testnet\)/);
  await withNet('test', () => {
    assert.throws(() => validateRecipients([{ address: main, sats: 1000 }]), /anderen Netz \(Mainnet\)/);
    assert.equal(validateRecipients([{ address: test, sats: 1000 }]).length, 1);
    assert.ok(isValidAddressFor(test, 'test'));
  });
  assert.match(trMsg('EN', `Adresse gehört zum anderen Netz (Testnet): ${test}`), /This is a Testnet address/);
  assert.match(trMsg('DE', `Adresse gehört zum anderen Netz (Mainnet): ${main}`), /Mainnet-Adresse/);
});

test('Testnet: Transaktion zu/von Testnet-Adressen lässt sich bauen und prüfen', async () => {
  await withNet('test', () => {
    const ours = deriveAddress(ABANDON, P);
    const other = deriveAddress(ABANDON, "m/44'/0'/0'/0/1");
    const src = new Transaction();
    src.addInput({ sourceTXID: '11'.repeat(32), sourceOutputIndex: 0, unlockingScript: new UnlockingScript(), sequence: 0xffffffff });
    src.addOutput({ satoshis: 5000, lockingScript: new P2PKH().lock(ours) });
    const hex = src.toHex();
    const { satoshis } = verifySourceUtxo(hex, { tx_hash: String(src.id('hex')), tx_pos: 0, value: 5000 }, ours);
    assert.equal(satoshis, 5000);
    // Ausgang an fremde Testnet-Adresse ist ein anderes Script
    assert.notEqual(new P2PKH().lock(other).toHex(), new P2PKH().lock(ours).toHex());
    // Schlüssel passt zur Testnet-Adresse (send.ts prüft toAddress(testnet) == fromAddress)
  });
});

test('Testnet: gleicher Seed → gleiche Adressen wie Desktop-Wallet (wenn Desktop-Ordner vorhanden)', () => {
  const f = desktopFile('wallet-derive.cjs', true);
  if (!f) return; // Desktop-Code nicht vorhanden – nur diese Prüfung entfällt
  const desk = require(f);
  for (const p of [P, "m/44'/0'/0'/0/3", "m/0'/0/0", "m/44'/236'/0'/0/0"]) {
    assert.equal(deriveAddress(ABANDON, p, '', 'test'), desk.deriveBip32(ABANDON, '', p, 'test').address, 'Testnet ' + p);
    assert.equal(deriveAddress(ABANDON, p, '', 'main'), desk.deriveBip32(ABANDON, '', p, 'main').address, 'Mainnet ' + p);
  }
  assert.equal(deriveAddress(ABANDON, 'kallubi', '', 'test'), desk.deriveKallubi(ABANDON, '', 'test').address);
});

test('Testnet: Wallet-Liste nach Netz getrennt; alte Wallets ohne Feld = Mainnet', () => {
  const list = [
    { id: 'a', network: undefined }, { id: 'b', network: 'main' as const }, { id: 'c', network: 'test' as const },
  ];
  assert.deepEqual(walletsForNet(list, 'main').map((w) => w.id), ['a', 'b']);
  assert.deepEqual(walletsForNet(list, 'test').map((w) => w.id), ['c']);
  assert.equal(walletNet({}), 'main');
  assert.equal(walletNet({ network: 'test' }), 'test');
});

test('Testnet: Adressbuch prüft Adressen streng nach aktivem Netz (kein Mischen)', async () => {
  const main = deriveAddress(ABANDON, P);
  const test = deriveAddress(ABANDON, P, '', 'test');
  const raw = JSON.stringify([{ id: '1', name: 'M', address: main, createdAt: 1 }, { id: '2', name: 'T', address: test, createdAt: 2 }]);
  assert.deepEqual(parseContacts(raw).map((c) => c.id), ['1']);
  await withNet('test', () => assert.deepEqual(parseContacts(raw).map((c) => c.id), ['2']));
});

/* ------------------------------ Flags ------------------------------ */

test('Flags: Standard der Store-Version – Tausch AUS, Node-Senden Auto (wie Desktop), Testnet-Schalter AN', () => {
  assert.equal(FEATURES.SWAP, false);
  assert.equal(swapEnabled(), false);
  assert.equal(FEATURES.SELL, false);
  assert.equal(FEATURES.NODE_BROADCAST, 'auto');
  assert.equal(FEATURES.TESTNET, true);
  assert.equal(testnetEnabled(), true);
});

test('Flags: Build-Variablen werden gelesen (Kindprozess)', () => {
  const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('EXPO_PUBLIC_KALLUBI_')));
  const run = (env: Record<string, string>) => JSON.parse(execFileSync(process.execPath, ['-e',
    `require('${root}/scripts/ts-register'); const f=require('${root}/src/config/features'); console.log(JSON.stringify(f.FEATURES))`],
    { env: { ...baseEnv, ...env }, encoding: 'utf8' }).trim());
  assert.deepEqual(run({ EXPO_PUBLIC_KALLUBI_SWAP: '1', EXPO_PUBLIC_KALLUBI_NODE: 'auto', EXPO_PUBLIC_KALLUBI_TESTNET: '0' }), { SWAP: true, SELL: false, NODE_BROADCAST: 'auto', TESTNET: false, OFFLINE: false, OFFLINE_MAINNET: true });
  assert.deepEqual(run({ EXPO_PUBLIC_KALLUBI_SWAP: 'yes', EXPO_PUBLIC_KALLUBI_NODE: 'maybe' }), { SWAP: false, SELL: false, NODE_BROADCAST: 'auto', TESTNET: true, OFFLINE: false, OFFLINE_MAINNET: true });
  assert.equal(run({ EXPO_PUBLIC_KALLUBI_NODE: 'off' }).NODE_BROADCAST, 'off');
  // r4: Verkauf nur mit SWAP=1 UND SELL=1
  assert.equal(run({ EXPO_PUBLIC_KALLUBI_SELL: '1' }).SELL, false);
  assert.equal(run({ EXPO_PUBLIC_KALLUBI_SWAP: '1', EXPO_PUBLIC_KALLUBI_SELL: '1' }).SELL, true);
  // 1.0.5: Offline-Signer in diesem Release Standard AUS; nur EXPO_PUBLIC_KALLUBI_OFFLINE=1 schaltet ein
  assert.equal(run({}).OFFLINE, false);
  assert.equal(run({ EXPO_PUBLIC_KALLUBI_OFFLINE: '0' }).OFFLINE, false);
  assert.equal(run({ EXPO_PUBLIC_KALLUBI_OFFLINE: '1' }).OFFLINE, true);
  // 1.0.5: Offline-Signer im Mainnet ist Standard AN; nur EXPO_PUBLIC_KALLUBI_OFFLINE_MAINNET=0 schaltet aus
  assert.equal(run({}).OFFLINE_MAINNET, true);
  assert.equal(run({ EXPO_PUBLIC_KALLUBI_OFFLINE_MAINNET: '1' }).OFFLINE_MAINNET, true);
  assert.equal(run({ EXPO_PUBLIC_KALLUBI_OFFLINE_MAINNET: '0' }).OFFLINE_MAINNET, false);
});

test('Flags: Tausch-Tab, Tausch-Seite und Schnellzugriff sind am Flag verdrahtet', () => {
  const layout = fs.readFileSync(root + '/src/app/(tabs)/_layout.tsx', 'utf8');
  assert.match(layout, /ALL_TABS\.filter\(\(x\) => x\.id !== 'swap' \|\| swapEnabled\(\)\)/);
  const swap = fs.readFileSync(root + '/src/app/(tabs)/swap.tsx', 'utf8');
  assert.match(swap, /if \(!swapEnabled\(\) \|\| !SwapScreen\) return <Redirect href="\/\(tabs\)\/overview" \/>/);
  assert.match(swap, /process\.env\.EXPO_PUBLIC_KALLUBI_SWAP === '1' \? require\('@\/features\/swap\/SwapScreen'\)\.default : null/);
  assert.ok(fs.existsSync(root + '/src/features/swap/SwapScreen.tsx'));
  const ov = fs.readFileSync(root + '/src/app/(tabs)/overview.tsx', 'utf8');
  // r4-UX: „Kaufen“ ist ein Tab (nur mit Flag), kein zweiter Schnellzugriff auf der Übersicht
  assert.doesNotMatch(ov, /id: 'swap'/);
});

/* ------------------------------ Node-Sync-Prüfung ------------------------------ */

const GOOD = { synced: true, chain: 'main', blocks: 1000, headers: 1001 };

test('Node: isSynced – wie Desktop wallet-node.cjs', () => {
  assert.equal(isSynced(GOOD, 'main'), true);
  assert.equal(isSynced({ ...GOOD, headers: 1000 }, 'main'), true);
  assert.equal(isSynced({ ...GOOD, headers: 1002 }, 'main'), false); // hängt >1 Block hinterher
  assert.equal(isSynced({ ...GOOD, synced: false }, 'main'), false);
  assert.equal(isSynced({ ...GOOD, synced: 'true' }, 'main'), false); // nur echtes true
  assert.equal(isSynced({ ...GOOD, chain: 'test' }, 'main'), false);
  assert.equal(isSynced({ ...GOOD, blocks: 0 }, 'main'), false);
  assert.equal(isSynced({ ...GOOD, blocks: 'x' }, 'main'), false);
  assert.equal(isSynced(GOOD, 'test'), false); // Testnet: nie der Mainnet-Node
  assert.equal(isSynced(null, 'main'), false);
  assert.equal(isSynced('synced', 'main'), false);
});

test('Node: txid aus Broadcast-Antwort, Erfolg nur bei GENAU unserer txid', async () => {
  const id = 'ab'.repeat(32);
  assert.equal(txidFromBroadcastResponse(JSON.stringify({ txid: id })), id);
  assert.equal(txidFromBroadcastResponse(JSON.stringify(id)), id);
  assert.equal(txidFromBroadcastResponse(id), id);
  assert.equal(txidFromBroadcastResponse(JSON.stringify({ result: id.toUpperCase() })), id);
  assert.equal(txidFromBroadcastResponse('error'), null);
  assert.equal(txidFromBroadcastResponse(''), null);
  const mk = (body: string, ok = true) => async () => ({ ok, status: ok ? 200 : 500, text: async () => body } as any);
  assert.equal(await sendRawViaNode(mk(JSON.stringify({ txid: id })), '00', id), id);
  await assert.rejects(sendRawViaNode(mk(JSON.stringify({ txid: 'cd'.repeat(32) })), '00', id), /fremde txid/);
  await assert.rejects(sendRawViaNode(mk('<html>ok</html>'), '00', id), /unklar/);
  await assert.rejects(sendRawViaNode(mk('boom', false), '00', id), /HTTP 500/);
});

test('Node: Status wird 60 s zwischengespeichert; Fehler → nicht verfügbar (wirft nie)', async () => {
  _resetNodeCache();
  let calls = 0;
  const f = async () => { calls++; return { ok: true, status: 200, json: async () => GOOD } as any; };
  const t0 = 1_000_000;
  assert.equal((await getSyncStatus(f, false, t0)).synced, true);
  await getSyncStatus(f, false, t0 + 30_000);
  assert.equal(calls, 1);
  await getSyncStatus(f, false, t0 + 61_000);
  assert.equal(calls, 2);
  _resetNodeCache();
  const bad = async () => { throw new Error('offline'); };
  assert.deepEqual(await getSyncStatus(bad as any, true, t0), { available: false, synced: false, reason: 'offline' });
  _resetNodeCache();
  const notOk = async () => ({ ok: false, status: 502, json: async () => ({}) } as any);
  assert.equal((await getSyncStatus(notOk as any, true, t0)).available, false);
});

/* ------------------------------ Sende-Weg (Broadcast) ------------------------------ */

function rawTx(): { hex: string; id: string } {
  const tx = new Transaction();
  tx.addInput({ sourceTXID: '22'.repeat(32), sourceOutputIndex: 1, unlockingScript: new UnlockingScript(), sequence: 0xffffffff });
  tx.addOutput({ satoshis: 1000, lockingScript: new P2PKH().lock(deriveAddress(ABANDON, P)) });
  const hex = tx.toHex();
  return { hex, id: localTxid(hex) };
}

async function withFetch<T>(handler: (url: string, init: any) => any, fn: (urls: string[]) => Promise<T>): Promise<T> {
  const old = globalThis.fetch;
  const urls: string[] = [];
  (globalThis as any).fetch = async (url: string, init: any) => { urls.push(String(url)); return handler(String(url), init); };
  try { return await fn(urls); } finally { (globalThis as any).fetch = old; }
}
const resp = (body: any, ok = true, status = 200) => ({ ok, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), json: async () => body });

test('Senden: Flag off → nur Datendienst, der Node wird NIE kontaktiert', async () => {
  const old = FEATURES.NODE_BROADCAST;
  FEATURES.NODE_BROADCAST = 'off';
  _resetNodeCache();
  try {
    const { hex, id } = rawTx();
    await withFetch((url) => (url.includes('/tx/raw') ? resp(JSON.stringify(id)) : resp({}, false, 500)), async (urls) => {
      assert.equal(await broadcastTx(hex), id);
      assert.equal(urls.length, 1);
      assert.match(urls[0], /api\.whatsonchain\.com\/v1\/bsv\/main\/tx\/raw$/);
      assert.ok(!urls.some((u) => u.includes('kallubi-bsv-explorer.de')));
    });
  } finally {
    FEATURES.NODE_BROADCAST = old;
    _resetNodeCache();
  }
});

test('Senden: Flag auto + Node synchron → Node (txid muss stimmen); sonst Datendienst', async () => {
  const old = FEATURES.NODE_BROADCAST;
  FEATURES.NODE_BROADCAST = 'auto';
  try {
    const { hex, id } = rawTx();
    // a) Node synchron und bestätigt unsere txid
    _resetNodeCache();
    await withFetch((url) => (url.endsWith('/status') ? resp(GOOD) : url.endsWith('/broadcast') ? resp({ txid: id }) : resp('x', false, 500)), async (urls) => {
      assert.equal(await broadcastTx(hex), id);
      assert.deepEqual(urls.map((u) => u.replace('https://status.kallubi-bsv-explorer.de', '')), ['/status', '/broadcast']);
    });
    // b) Node nicht synchron → kein Broadcast an den Node, Datendienst
    _resetNodeCache();
    await withFetch((url) => (url.endsWith('/status') ? resp({ ...GOOD, synced: false }) : url.includes('/tx/raw') ? resp(JSON.stringify(id)) : resp('x', false, 500)), async (urls) => {
      assert.equal(await broadcastTx(hex), id);
      assert.ok(!urls.some((u) => u.endsWith('/broadcast')));
      assert.ok(urls.some((u) => u.includes('whatsonchain') && u.endsWith('/tx/raw')));
    });
    // c) Node meldet synchron, antwortet aber mit falscher txid → Datendienst
    _resetNodeCache();
    await withFetch((url) => (url.endsWith('/status') ? resp(GOOD) : url.endsWith('/broadcast') ? resp({ txid: 'cd'.repeat(32) }) : url.includes('/tx/raw') ? resp(JSON.stringify(id)) : resp('x', false, 500)), async (urls) => {
      assert.equal(await broadcastTx(hex), id);
      assert.ok(urls.some((u) => u.includes('whatsonchain')));
    });
    // d) Status nicht erreichbar → Datendienst
    _resetNodeCache();
    await withFetch((url) => { if (url.endsWith('/status')) throw new Error('offline'); return url.includes('/tx/raw') ? resp(JSON.stringify(id)) : resp('x', false, 500); }, async (urls) => {
      assert.equal(await broadcastTx(hex), id);
      assert.ok(!urls.some((u) => u.endsWith('/broadcast')));
    });
    // e) Testnet: nie der Node, nicht einmal der Status; Datendienst /test
    _resetNodeCache();
    await withNet('test', () => withFetch((url) => (url.includes('/tx/raw') ? resp(JSON.stringify(id)) : resp('x', false, 500)), async (urls) => {
      assert.equal(await broadcastTx(hex), id);
      assert.equal(urls.length, 1);
      assert.match(urls[0], /\/v1\/bsv\/test\/tx\/raw$/);
    }));
  } finally {
    FEATURES.NODE_BROADCAST = old;
    _resetNodeCache();
  }
});

test('Texte: der Name des Datendienstes kommt in keinem sichtbaren Text vor', () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(tsx?|json)$/.test(e.name)) files.push(p); } };
  walk(root + '/src/app'); walk(root + '/src/i18n'); walk(root + '/src/components');
  for (const f of files) assert.ok(!/whatsonchain/i.test(fs.readFileSync(f, 'utf8')), 'Datendienst-Name in ' + path.relative(root, f));
  const app = JSON.parse(fs.readFileSync(root + '/app.json', 'utf8'));
  assert.ok(!/whatsonchain/i.test(JSON.stringify(app)));
});
