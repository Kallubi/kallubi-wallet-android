/** 1.0.5: buy pays out to the current rotating receive address; status accepts every own address; sell keeps the main address. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCreate, checkCreated, checkStatusFor, depositFromStatus, isOwnPayout } from '../src/services/swap';
import { deriveAddress } from '../src/services/wallet';

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const MAIN = deriveAddress(SEED, "m/44'/0'/0'/0/0", '', 'main');
const R3 = deriveAddress(SEED, "m/44'/0'/0'/0/3", '', 'main');
const KALLUBI = deriveAddress(SEED, 'kallubi', '', 'main');
const FOREIGN = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
const BTC_REFUND = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

test('buy: create uses the rotated receive address as payout; created answer must match it', () => {
  const body = buildCreate({ from: 'btc', to: 'bsv', amount: '0.01', refundAddress: BTC_REFUND }, R3, 'main');
  assert.equal(body.address, R3);
  assert.doesNotThrow(() => checkCreated({ id: 'abc123def456', payinAddress: BTC_REFUND.replace('mdq', 'mdx'), payoutAddress: R3, refundAddress: BTC_REFUND } as any, body));
  assert.throws(() => checkCreated({ id: 'abc123def456', payinAddress: BTC_REFUND, payoutAddress: MAIN } as any, body));
});

test('status: main address, rotated receive addresses and the Kallubi address count; a foreign address is rejected', () => {
  const own = new Set([MAIN, R3, KALLUBI]);
  const st = (payout: string) => ({ id: 'abc123def456', toCurrency: 'bsv', payoutAddress: payout } as any);
  assert.doesNotThrow(() => checkStatusFor(st(MAIN), 'abc123def456', own)); // older swaps to the main address
  assert.doesNotThrow(() => checkStatusFor(st(R3), 'abc123def456', own));
  assert.doesNotThrow(() => checkStatusFor(st(KALLUBI), 'abc123def456', own));
  assert.throws(() => checkStatusFor(st(FOREIGN), 'abc123def456', own), /gehört nicht/);
  assert.doesNotThrow(() => checkStatusFor(st(MAIN), 'abc123def456', MAIN)); // string form still works
  assert.equal(isOwnPayout('', own), false); assert.equal(isOwnPayout(R3, [MAIN, R3]), true);
});

test('sell (off in this build): refund stays the main address; destination may not be ANY own address', () => {
  const body = buildCreate({ from: 'bsv', to: 'btc', amount: '0.01', address: BTC_REFUND }, MAIN, 'main', [MAIN, R3]);
  assert.equal(body.refundAddress, MAIN);
  assert.throws(() => buildCreate({ from: 'bsv', to: 'btc', amount: '0.01', address: R3 }, MAIN, 'main', [MAIN, R3]));
  const st = { id: 'x', fromCurrency: 'bsv', status: 'waiting', refundAddress: MAIN, payinAddress: FOREIGN, expectedAmountFrom: 0.01 } as any;
  assert.throws(() => depositFromStatus({ ...st, refundAddress: R3 }, MAIN), /gehört nicht/);
});

test('SwapScreen: payout from the rotating receive address, status with the full own set, sell + locks keep the wallet identity', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'features', 'swap', 'SwapScreen.tsx'), 'utf8');
  assert.match(src, /const payTo = to === 'bsv' \? await payoutNow\(mineNow\) : own/);
  assert.equal((src.match(/checkStatusFor\([^;]*await ownNow\(\)\)/g) ?? []).length, 3);
  assert.doesNotMatch(src, /checkStatusFor\([^;]*, own\);/);
  assert.match(src, /depositFromStatus\(st, own,/);
  assert.match(src, /activeLockedSats\(await loadLocks\(\), own\)/);
  assert.match(src, /payout: body\.address/); // the record keeps its own payout address
});
