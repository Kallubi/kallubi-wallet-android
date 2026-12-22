/**
 * 28.11.2026: Offline-Gebühr und Standard-Gebührenstufe wie die Desktop-Wallet; keine ARC-Abfrage mehr.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as off from '../src/vendor/kallubi-offline/kallubi-offline.js';
import { estimateSize, feeForSize } from '../src/services/fee';
import { buildFeeOptions, DEFAULT_TIER } from '../src/services/feeHelper';

const ROOT = path.join(__dirname, '..');

test('Offline: Standard = Wallet-Regel „normal“ (100 sat/kB + 10 %, mind. 50) – gleich wie die Senden-Seite', () => {
  assert.equal((off as any).DEFAULT_FEE_RATE, 'normal');
  for (let n = 1; n <= 12; n++) {
    const size = estimateSize(n, 2);
    assert.equal((off as any).estimateSize(n, 2), size);
    assert.equal(Number((off as any).normalFeeSats(size)), feeForSize(size, 'auto'), 'n=' + n);
    assert.equal(buildFeeOptions(size).find((o) => o.tier === DEFAULT_TIER)!.sats, feeForSize(size, 'auto'));
  }
});

test('Offline-Bündel ist identisch mit dem der Desktop-Wallet (gleiche Gebührenregel überall)', () => {
  const sib = path.join(ROOT, '..', 'desktop'); // Desktop-Quelle im selben Arbeitsordner
  const desk = process.env.KALLUBI_DESKTOP || (fs.existsSync(path.join(sib, 'vendor/kallubi-offline/kallubi-offline.js')) ? sib : path.join(ROOT, '..', '..', 'kallubi-desktop-r6'));
  const a = path.join(ROOT, 'src/vendor/kallubi-offline/kallubi-offline.js');
  const b = path.join(desk, 'vendor/kallubi-offline/kallubi-offline.js');
  if (!fs.existsSync(b)) return; // Desktop-Quelle nicht daneben (frischer Klon)
  assert.equal(fs.readFileSync(a, 'utf8'), fs.readFileSync(b, 'utf8'));
});

test('Keine Gebühren-Server mehr in der erlaubten Domainliste und im Code', () => {
  const dom = fs.readFileSync(path.join(ROOT, 'security/allowed-domains.txt'), 'utf8');
  assert.ok(!/arc\.taal\.com|arc\.gorillapool\.io/.test(dom));
  const send = fs.readFileSync(path.join(ROOT, 'src/app/(tabs)/send.tsx'), 'utf8');
  assert.ok(!/fetchPolicyRate/.test(send));
});
