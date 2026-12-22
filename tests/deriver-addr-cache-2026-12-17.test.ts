/** 1.0.5 Leistung: HdDeriver merkt Adressen je Pfad – gleiche Ergebnisse, keine zweite Schlüsselrechnung. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HdDeriver } from '../src/services/restore';

// öffentlicher BIP39-Testvektor (kein echtes Guthaben)
const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

test('Adress-Cache: gleiche Adresse wie ohne Cache, zweiter Aufruf rechnet nicht neu', () => {
  const d = new HdDeriver(M, '', 'main');
  const fresh = new HdDeriver(M, '', 'main');
  const paths = ["m/44'/0'/0'/0/0", "m/44'/0'/0'/0/1", "m/44'/236'/0'/1/5", 'kallubi'];
  const first = paths.map((p) => d.address(p));
  assert.deepEqual(first, paths.map((p) => fresh.address(p)));
  assert.equal(new Set(first).size, paths.length);
  let calls = 0;
  const orig = (d as any).privateKey.bind(d);
  (d as any).privateKey = (p: string) => { calls++; return orig(p); };
  assert.deepEqual(paths.map((p) => d.address(p)), first);
  assert.equal(calls, 0, 'zweiter Durchgang aus dem Cache');
});

test('Adress-Cache: Testnet getrennt von Mainnet, Passphrase getrennt', () => {
  const p = "m/44'/0'/0'/0/0";
  assert.notEqual(new HdDeriver(M, '', 'main').address(p), new HdDeriver(M, '', 'test').address(p));
  assert.notEqual(new HdDeriver(M, '', 'main').address(p), new HdDeriver(M, 'x', 'main').address(p));
});

test('Adress-Cache: ungültiger Pfad wirft weiterhin', () => {
  const d = new HdDeriver(M, '', 'main');
  assert.throws(() => d.address("m/44'/x"));
  assert.throws(() => d.address("m/44'/x"));
});
