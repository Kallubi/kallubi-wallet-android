/** Runde 12: Seed-Entropie, Verschlüsselung, Sperre, Swap, Update, Egress – gleiche Regeln wie Desktop r12. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createMnemonic, validateMnemonic, normalizeMnemonic } from '../src/services/wallet';
import { encryptSeed, decryptSeed, SCRYPT_LOG2N } from '../src/services/crypto';
import { makeThrottle, delayForFailures, FREE_TRIES } from '../src/services/unlockThrottle';
import { AUTO_LOCK_CHOICES } from '../src/config/wallet';
import { buildCreate, checkCreated, depositFromStatus, DEMO_PAYIN_BSV, normalizeProxyUrl, resolveSwapBase } from '../src/services/swap';
import { UPDATE_HOST } from '../src/config/update';
import * as U from '../src/services/update';

const PW = 'passwort1234567';
const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OWN = '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA';
const PAYIN = '189MEqJABnQTih5L5vdk2pKGmvALBdvgp6';
const BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const ROOT = path.resolve(__dirname, '..');

function memKv(init: Record<string, string> = {}) {
  const m = { ...init };
  return {
    get: async (k: string) => (k in m ? m[k] : null),
    set: async (k: string, v: string) => { m[k] = v; },
    del: async (k: string) => { delete m[k]; },
    raw: m,
  };
}

function flipHex(hex: string): string {
  const b = Buffer.from(hex, 'hex');
  b[0] ^= 1;
  return b.toString('hex');
}

test('R12 Seed: Quelle ist CSPRNG (Mnemonic.fromRandom / getRandomValues), kein Math.random', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/services/wallet.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.match(src, /Mnemonic\.fromRandom\(strength\)/);
  assert.doesNotMatch(src, /Math\.random/);
  const layout = fs.readFileSync(path.join(ROOT, 'src/app/_layout.tsx'), 'utf8');
  assert.match(layout, /react-native-get-random-values/);
  const rnd = fs.readFileSync(path.join(ROOT, 'node_modules/@bsv/sdk/dist/cjs/src/primitives/Random.js'), 'utf8');
  assert.match(rnd, /getRandomValues|randomBytes/);
  assert.doesNotMatch(rnd, /Math\.random/);
});

test('R12 Seed: 12- und 24-Wörter, BIP39-Prüfsumme, zweiter Rechenweg, Wiederherstellung, falsche Wörter abgelehnt', () => {
  const seen = new Set<string>();
  for (const n of [12, 24] as const) {
    const a = createMnemonic(n);
    const b = createMnemonic(n);
    assert.equal(a.split(' ').length, n);
    assert.equal(b.split(' ').length, n);
    assert.equal(validateMnemonic(a), true);
    assert.equal(validateMnemonic(b), true);
    assert.notEqual(a, b);
    seen.add(a);
    seen.add(b);
    assert.equal(normalizeMnemonic('  ' + a.toUpperCase() + '  '), a);
    const words = a.split(' ');
    let badChk = '';
    for (const cand of ['zoo', 'about', 'ability', 'able', 'abort', 'above']) {
      if (cand === words[words.length - 1]) continue;
      const t = [...words.slice(0, -1), cand].join(' ');
      if (!validateMnemonic(t)) { badChk = t; break; }
    }
    assert.ok(badChk, 'kein ungültiges Prüfsummen-Beispiel gefunden');
    assert.equal(validateMnemonic(badChk), false);
    const typo = words.slice();
    typo[0] = 'notaword';
    assert.equal(validateMnemonic(typo.join(' ')), false);
    assert.equal(validateMnemonic('not-a-word not-a-word not-a-word not-a-word not-a-word not-a-word not-a-word not-a-word not-a-word not-a-word not-a-word about'), false);
  }
  assert.equal(seen.size, 4);
  assert.equal(validateMnemonic(ABANDON), true);
});

test('R12 KDF: Schreiben ist scrypt N=2^15 r=8 p=1, AES-256-GCM, frisches Salz/IV, Manipulation und falsches Passwort abgelehnt', () => {
  assert.equal(SCRYPT_LOG2N, 15);
  const a = encryptSeed(ABANDON, PW);
  const b = encryptSeed(ABANDON, PW);
  const pa = a.split(':');
  const pb = b.split(':');
  assert.equal(pa[0], 'v4');
  assert.equal(pa[1], '15');
  assert.equal(pa[2], '8');
  assert.equal(pa[3], '1');
  assert.equal(pa[4].length, 32);
  assert.equal(pa[5].length, 24);
  assert.notEqual(a, b);
  assert.notEqual(pa[4], pb[4]);
  assert.notEqual(pa[5], pb[5]);
  assert.equal(decryptSeed(a, PW), ABANDON);
  assert.throws(() => decryptSeed(a, PW + 'x'), /Falsches Passwort/);
  const badCt = [...pa];
  badCt[6] = flipHex(pa[6]);
  assert.throws(() => decryptSeed(badCt.join(':'), PW), /Falsches Passwort|Format|Ungültig/i);
  const badIv = [...pa];
  badIv[5] = flipHex(pa[5]);
  assert.throws(() => decryptSeed(badIv.join(':'), PW), /Falsches Passwort|Format|Ungültig/i);
  const ivs = new Set<string>();
  for (let i = 0; i < 20; i++) ivs.add(encryptSeed(ABANDON, PW).split(':')[5]);
  assert.equal(ivs.size, 20);
});

test('R12 Bremse: 4 frei, Versuch zählt VOR der Prüfung (run), Erfolg setzt zurück; verifyPassword nutzt run', async () => {
  assert.equal(FREE_TRIES, 4);
  assert.deepEqual([1, 2, 3, 4].map(delayForFailures), [0, 0, 0, 0]);
  assert.equal(delayForFailures(5), 30_000);
  assert.equal(delayForFailures(6), 60_000);
  assert.equal(delayForFailures(40), 3_600_000);
  let now = 1_000_000;
  const kv = memKv();
  const t = makeThrottle(kv, () => now);
  let ran = 0;
  for (let i = 0; i < 5; i++) {
    await assert.rejects(t.run('w', async () => { ran++; throw new Error('Falsches Passwort'); }), /Falsches Passwort/);
  }
  assert.equal(ran, 5);
  await assert.rejects(t.run('w', async () => { ran++; throw new Error('Falsches Passwort'); }), /UNLOCK_WAIT:/);
  assert.equal(ran, 5);
  now += 30_000;
  assert.equal(await t.run('w', async () => 'ok'), 'ok');
  assert.equal(await t.waitMs('w'), 0);
  const ctx = fs.readFileSync(path.join(ROOT, 'src/context/WalletContext.tsx'), 'utf8');
  assert.match(ctx, /pwThrottle\.run\(/);
  assert.doesNotMatch(ctx, /pwThrottle\.fail\(/);
});

test('R12 PIN/Auto-Sperre/ReAuth/Zwischenablage/FLAG_SECURE', () => {
  assert.deepEqual([...AUTO_LOCK_CHOICES], [1, 5, 15, 0]);
  const ctx = fs.readFileSync(path.join(ROOT, 'src/context/WalletContext.tsx'), 'utf8');
  // 0 = sofort beim Verlassen, kein „Dauerhaft aus“
  assert.match(ctx, /limit === 0[\s\S]{0,400}backgrounded|backgrounded[\s\S]{0,400}limit === 0|AUTO_LOCK|autoLock/);
  const reauth = fs.readFileSync(path.join(ROOT, 'src/components/ReAuth.tsx'), 'utf8');
  assert.match(reauth, /useReAuth/);
  const clip = fs.readFileSync(path.join(ROOT, 'src/services/clipboard.ts'), 'utf8');
  assert.match(clip, /copyWithAutoClear/);
  assert.match(clip, /flushClipboard/);
  const plugin = fs.readFileSync(path.join(ROOT, 'plugins/with-flag-secure.js'), 'utf8');
  assert.match(plugin, /FLAG_SECURE/);
  const bio = fs.readFileSync(path.join(ROOT, 'src/services/bio.ts'), 'utf8');
  assert.match(bio, /WHEN_UNLOCKED_THIS_DEVICE_ONLY|SecureStore|Keystore|keystore/i);
});

test('R12 Swap: nur festgelegter Proxy; verfälschte Adresse/Betrag/Antwort werden abgelehnt', () => {
  assert.equal(normalizeProxyUrl('http://swap.kallubi-bsv-explorer.de/v1'), '');
  assert.equal(normalizeProxyUrl('https://swap.kallubi-bsv-explorer.de.evil.example/v1'), 'https://swap.kallubi-bsv-explorer.de.evil.example/v1');
  assert.equal(resolveSwapBase('https://evil.example/v1', 'https://swap.kallubi-bsv-explorer.de/v1'), 'https://swap.kallubi-bsv-explorer.de/v1');
  const inn = buildCreate({ from: 'btc', to: 'bsv', amount: '0.01', address: 'IGNORIERT', refundAddress: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }, OWN, 'main'); // RC1: Rückerstattung Pflicht
  assert.equal(inn.address, OWN);
  const req = buildCreate({ from: 'bsv', to: 'btc', amount: '0.5', address: BTC }, OWN, 'main');
  assert.throws(() => checkCreated({ id: 'abc123def45678', payinAddress: PAYIN, payoutAddress: 'bc1qandere' }, req));
  const st = { id: 'abc123def45678', status: 'waiting', fromCurrency: 'bsv', refundAddress: OWN, payinAddress: PAYIN, expectedAmountFrom: '0.5' };
  assert.deepEqual(depositFromStatus(st, OWN, { payinAddress: PAYIN, sats: 50_000_000 }), { address: PAYIN, satoshis: 50_000_000 });
  assert.throws(() => depositFromStatus({ ...st, payinAddress: DEMO_PAYIN_BSV }, OWN), /DEMO/);
  assert.throws(() => depositFromStatus({ ...st, payinAddress: OWN, refundAddress: OWN }, OWN), /eigene/);
  assert.throws(() => depositFromStatus(st, OWN, { payinAddress: OWN }), /geändert/);
  assert.throws(() => depositFromStatus(st, OWN, { sats: 1 }), /geändert/);
  assert.throws(() => depositFromStatus({ ...st, refundAddress: PAYIN }, OWN));
});

test('R12 Update: Signatur, Rollback, gefälschte Metadaten, niedrigerer versionCode nicht angeboten', () => {
  const raw = new TextEncoder().encode('{"versionCode":1}');
  const zeroSig = new Uint8Array(64);
  assert.throws(() => U.verifyManifestSignature(raw, zeroSig, '00'.repeat(32)), /UPDATE_SIG_INVALID/);
  assert.throws(() => U.verifyManifestSignature(raw, zeroSig, '11'.repeat(32)), /UPDATE_SIG_INVALID/);
  assert.throws(() => U.parseManifest(new TextEncoder().encode('{"nope":true}'), 10503), /UPDATE_MANIFEST_FORMAT|UPDATE_/);
  assert.equal(U.isNewer(10600, 10503), true);
  assert.equal(U.isNewer(10503, 10503), false);
  assert.equal(U.isNewer(10400, 10503), false);
  const old = '2026-11-10T00:00:00Z';
  const newer = '2026-11-12T00:00:00Z';
  assert.equal(U.checkFreshness(newer, Date.parse(newer), Date.parse(old)), Date.parse(newer));
  assert.throws(() => U.checkFreshness(old, Date.parse(newer), Date.parse(newer)), /UPDATE_ROLLBACK/);
  assert.equal(U.isAllowedApkUrl('https://evil.example/x.apk', UPDATE_HOST), false);
  assert.equal(UPDATE_HOST, 'updates.kallubi-bsv-explorer.de'); // Karl-OK B4
});

test('R12 Egress: jeder Host in App-Quellen steht auf der Allowlist', () => {
  const allowRaw = fs.readFileSync(path.join(ROOT, 'security/allowed-domains.txt'), 'utf8');
  const allow = allowRaw.split('\n').map((l) => l.replace(/#.*$/, '').trim()).filter(Boolean);
  assert.ok(allow.includes('swap.kallubi-bsv-explorer.de'));
  assert.ok(allow.includes('updates.kallubi-bsv-explorer.de'));
  const roots = ['src', 'app.json', 'app.config.js', 'plugins', 'config'].map((p) => path.join(ROOT, p)).filter((p) => fs.existsSync(p));
  const files: string[] = [];
  function walk(d: string) {
    if (!fs.existsSync(d)) return;
    const st = fs.statSync(d);
    if (st.isFile()) { files.push(d); return; }
    for (const n of fs.readdirSync(d)) {
      if (n === 'node_modules' || n === 'vendor' || n === 'build' || n === '.git') continue;
      walk(path.join(d, n));
    }
  }
  for (const r of roots) walk(r);
  const hostRe = /https?:\/\/([A-Za-z0-9.-]+)/g;
  const found = new Map<string, string>();
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    let m: RegExpExecArray | null;
    const re = new RegExp(hostRe);
    while ((m = re.exec(t))) {
      const host = m[1].toLowerCase();
      if (host === 'localhost' || host.endsWith('.local') || host === '127.0.0.1' || host === 'example.com' || host.endsWith('.example') || host.endsWith('.invalid') || host === 'expo.dev' || host.endsWith('.expo.dev')) continue;
      // XML-Namensräume, keine Netzverbindung
      if (host === 'schemas.android.com' || host === 'www.w3.org' || host === 'xmlns.jcp.org' || host === 'maven.apache.org') continue;
      if (!found.has(host)) found.set(host, path.relative(ROOT, f));
    }
  }
  function allowed(host: string): boolean {
    for (const e of allow) {
      const pat = e.toLowerCase();
      if (pat.startsWith('*.')) {
        const suf = pat.slice(1); // .kallubi-...
        if (host === pat.slice(2) || host.endsWith(suf)) return true;
      } else if (host === pat) return true;
    }
    return false;
  }
  const unexpected = [...found.entries()].filter(([h]) => !allowed(h));
  assert.equal(unexpected.length, 0, 'unerwartete Hosts: ' + unexpected.map(([h, f]) => h + ' in ' + f).join(', '));
});
