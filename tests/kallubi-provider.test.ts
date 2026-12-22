/** Kallubi-Datenanbieter (ab 1.0.5 erste Quelle für Mainnet, WhatsOnChain als Rückfall) und Parser der Explorer-API. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DATA_FALLBACK, DATA_SOURCE, KALLUBI_API_BASE } from '../src/config/wallet';
import { FEATURES } from '../src/config/features';
import {
  chainConfig, isAllowedKallubiUrl, kallubiV1,
  parseKallubiBalance, parseKallubiHistory, parseKallubiUnspent,
} from '../src/services/chain';

const TX = 'aa'.repeat(32);

test('Datenquelle: eigene Kallubi-API zuerst (Mainnet), WhatsOnChain als Rückfall, Basis-URL erlaubt', () => {
  assert.equal(DATA_SOURCE, 'kallubi');
  assert.equal(DATA_FALLBACK, 'woc');
  assert.equal(KALLUBI_API_BASE, 'https://node.kallubi-bsv-explorer.de');
  assert.equal(chainConfig.provider, 'kallubi');
  assert.equal(chainConfig.kallubiBaseUrl, KALLUBI_API_BASE);
  assert.equal(isAllowedKallubiUrl(KALLUBI_API_BASE), true);
  assert.equal(isAllowedKallubiUrl('http://127.0.0.1:8791'), false);
  assert.match(kallubiV1(), /\/v1\/bsv\/main$/);
  assert.equal(FEATURES.NODE_BROADCAST, 'auto');
});

test('Kallubi-Parser: Balance, Unspent (Felder der Explorer-API), Verlauf, unvollständig → Fehler', () => {
  assert.deepEqual(parseKallubiBalance({ confirmed: 100, unconfirmed: -20, utxos: 1 }), { confirmed: 100, unconfirmed: -20, total: 80 });
  assert.throws(() => parseKallubiBalance({ confirmed: -1, unconfirmed: 0 }));
  assert.throws(() => parseKallubiBalance({ error: 'index unavailable' }));

  const u = parseKallubiUnspent({
    unspent: [
      { txid: TX, vout: 1, value: 300, height: 10, spentInMempool: true },
      { tx_hash: 'bb'.repeat(32), tx_pos: 0, value: 50, height: 0 },
    ],
    truncated: false,
  });
  assert.equal(u.utxos.length, 2);
  assert.equal(u.utxos[0].tx_hash, TX);
  assert.equal(u.utxos[0].tx_pos, 1);
  assert.equal(u.utxos[0].isSpentInMempoolTx, true);
  assert.throws(() => parseKallubiUnspent({ unspent: [{ txid: TX, vout: 0, value: 1 }], truncated: true }));
  assert.throws(() => parseKallubiUnspent({ unspent: 'nope' }));

  const h = parseKallubiHistory({
    unconfirmed: [{ tx_hash: TX, height: 0, received: 10, spent: 0 }],
    confirmed: [{ tx_hash: 'cc'.repeat(32), height: 100, received: 0, spent: 10 }],
    next: '99:' + 'dd'.repeat(32) + ':3',
  });
  assert.equal(h.items.length, 2);
  assert.equal(h.items[0].txid, TX);
  assert.equal(h.next, '99:' + 'dd'.repeat(32) + ':3');
  assert.equal(parseKallubiHistory({ unconfirmed: [], confirmed: [], next: 'bad' }).next, null);
  assert.throws(() => parseKallubiHistory({ confirmed: 'x' }));
});
