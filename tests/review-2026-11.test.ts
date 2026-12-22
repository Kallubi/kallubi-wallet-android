/** Unabhängige Prüfung 2026-11: Signaturprüfung, Preis-Plausibilität, keine eingebauten Wallets, Abhängigkeiten = Lockfile. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { execSync } from 'child_process';
import { Mnemonic, P2PKH, PrivateKey, Transaction, UnlockingScript } from '@bsv/sdk';
import { verifySignedInputs } from '../src/services/send';
import { parsePrices } from '../src/services/fiat';

async function signedFixture(sats: number) {
  const key = PrivateKey.fromRandom(); // nur im Speicher
  const addr = key.toPublicKey().toAddress('mainnet') as string;
  const src = new Transaction();
  src.addInput({ sourceTXID: '00'.repeat(32), sourceOutputIndex: 0, unlockingScript: new UnlockingScript(), sequence: 0xffffffff });
  src.addOutput({ satoshis: sats, lockingScript: new P2PKH().lock(addr) });
  const tx = new Transaction();
  tx.addInput({ sourceTransaction: src, sourceOutputIndex: 0, unlockingScriptTemplate: new P2PKH().unlock(key), sequence: 0xffffffff });
  tx.addOutput({ satoshis: sats - 100, lockingScript: new P2PKH().lock(addr) });
  await tx.sign();
  return { raw: tx.toHex(), lock: new P2PKH().lock(addr).toHex(), sats };
}

test('Signaturprüfung: echte BIP143/FORKID-Signatur wird angenommen', async () => {
  const f = await signedFixture(10000);
  assert.equal(verifySignedInputs(f.raw, [{ satoshis: f.sats, lockingScriptHex: f.lock }]), true);
});

test('Signaturprüfung: falscher Betrag, fremdes Skript, Sighash ≠ 0x41, veränderter Ausgang → Abbruch', async () => {
  const f = await signedFixture(10000);
  assert.throws(() => verifySignedInputs(f.raw, [{ satoshis: f.sats + 1, lockingScriptHex: f.lock }]), /Signaturprüfung fehlgeschlagen/);
  const other = new P2PKH().lock(PrivateKey.fromRandom().toPublicKey().toAddress('mainnet') as string).toHex();
  assert.throws(() => verifySignedInputs(f.raw, [{ satoshis: f.sats, lockingScriptHex: other }]), /Schlüssel passt nicht/);
  const t0 = Transaction.fromHex(f.raw);
  const pubHex = Buffer.from(t0.inputs[0].unlockingScript!.chunks[1].data!).toString('hex');
  const i = f.raw.indexOf('4121' + pubHex);
  assert.ok(i > 0);
  const rawSig = f.raw.slice(0, i) + '0121' + pubHex + f.raw.slice(i + 4 + pubHex.length);
  assert.throws(() => verifySignedInputs(rawSig, [{ satoshis: f.sats, lockingScriptHex: f.lock }]), /Sighash/);
  const t1 = new Transaction(t0.version, t0.inputs, [{ satoshis: (t0.outputs[0].satoshis as number) - 1, lockingScript: t0.outputs[0].lockingScript }], t0.lockTime);
  assert.throws(() => verifySignedInputs(t1.toHex(), [{ satoshis: f.sats, lockingScriptHex: f.lock }]), /Eingang 1/);
  assert.throws(() => verifySignedInputs(f.raw, []), /Eingänge/);
});

test('Preis: EUR/USD-Verhältnis muss plausibel sein (wie Desktop)', () => {
  assert.ok(parsePrices({ 'bitcoin-cash-sv': { eur: 30, usd: 33 } }));
  assert.equal(parsePrices({ 'bitcoin-cash-sv': { eur: 30, usd: 3300 } }), null);
  assert.equal(parsePrices({ 'bitcoin-cash-sv': { eur: 3000, usd: 33 } }), null);
});

/* ---------------- Keine eingebauten Wallets ---------------- */
const ROOT = path.join(__dirname, '..');
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58check(s: string): Buffer | null {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex;
  let b = Buffer.from(n === 0n ? '' : hex, 'hex');
  const pad = s.length - s.replace(/^1+/, '').length;
  b = Buffer.concat([Buffer.alloc(pad), b]);
  if (b.length < 5) return null;
  const body = b.subarray(0, b.length - 4);
  const sum = crypto.createHash('sha256').update(crypto.createHash('sha256').update(body).digest()).digest().subarray(0, 4);
  return sum.equals(b.subarray(b.length - 4)) ? body : null;
}
function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['build', '.gradle', 'node_modules', 'generated', 'intermediates'].includes(e.name)) walk(p, out); }
    else if (/\.(ts|tsx|js|cjs|json|xml|kt|java|properties|gradle)$/.test(e.name)) out.push(p);
  }
  return out;
}
// Ausgelieferter Code: src/, app.json, plugins/, android/app/src/main. Einzige erlaubte Adresse: die „Brenn“-Adresse (ohne Schlüssel) der Swap-Vorschau.
const ALLOWED = new Set(['1111111111111111111114oLvT2']);
test('Keine eingebauten Wallets: App-Code enthält keine Adresse, keinen WIF/xprv und keine Seed-Phrase', () => {
  const words = new Set<string>(new Mnemonic().Wordlist.value);
  const files = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'plugins')), ...walk(path.join(ROOT, 'android/app/src/main')), path.join(ROOT, 'app.json')];
  const hits: string[] = [];
  for (const p of files) {
    const t = fs.readFileSync(p, 'utf8');
    for (const s of t.match(/[1-9A-HJ-NP-Za-km-z]{26,112}/g) ?? []) {
      if (ALLOWED.has(s)) continue;
      const d = b58check(s);
      if (!d) continue;
      if (d.length === 21 || (d.length >= 33 && (d[0] === 0x80 || d[0] === 0xef)) || d.length === 78) hits.push(path.relative(ROOT, p) + ': ' + s.slice(0, 4) + '…');
    }
    for (const m of t.match(/[a-z]+(?: [a-z]+){11,23}/g) ?? []) {
      let run = 0;
      for (const w of m.split(' ')) { run = words.has(w) ? run + 1 : 0; if (run === 12) hits.push(path.relative(ROOT, p) + ': 12 Seed-Wörter am Stück'); }
    }
  }
  assert.deepEqual(hits, []);
});

const DENY = new Set<string>(JSON.parse(fs.readFileSync(path.join(__dirname, 'vectors/deny-addresses.json'), 'utf8')).sha256);
test('Keine eingebauten Wallets: keine bekannte echte Adresse und keine Wallet-Datei im Repo (auch Tests)', () => {
  const files = execSync('git ls-files', { cwd: ROOT }).toString().split('\n').filter(Boolean);
  const bad = /(^|\/)(wallet\.enc\.json.*|wallets-index.*\.json|timelocks\.json|.*\.wif|.*seed-neu.*)$/i;
  assert.deepEqual(files.filter((f) => bad.test(f)), []);
  const hits: string[] = [];
  for (const rel of files) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p) || fs.statSync(p).size > 5e6) continue;
    for (const s of fs.readFileSync(p).toString('latin1').match(/[1-9A-HJ-NP-Za-km-z]{25,35}/g) ?? []) {
      if (DENY.has(crypto.createHash('sha256').update(s).digest('hex'))) hits.push(rel);
    }
  }
  assert.deepEqual(hits, []);
});

/* ---------------- Abhängigkeiten ---------------- */
const CRITICAL = ['@bsv/sdk', '@noble/ciphers', '@noble/curves', '@noble/hashes', 'react-native-get-random-values', 'buffer', 'expo-secure-store', 'expo-crypto', 'expo-local-authentication', 'expo-clipboard'];
test('Abhängigkeiten: sicherheitskritische Pakete exakt festgelegt und genau wie im Lockfile installiert', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  for (const name of CRITICAL) {
    const want = pkg.dependencies[name];
    assert.match(String(want), /^\d+\.\d+\.\d+$/, name + ' muss exakt festgelegt sein (kein ^/~)');
    assert.equal(lock.packages['node_modules/' + name].version, want, name + ': Lockfile');
    assert.equal(lock.packages[''].dependencies[name], want, name + ': Lockfile-Kopf');
    const installed = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
    assert.equal(installed, want, name + ': installiert ≠ Lockfile (npm ci ausführen)');
  }
});
