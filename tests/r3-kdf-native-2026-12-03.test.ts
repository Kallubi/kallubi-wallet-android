/**
 * R3 (Karl-OK 3.12.): native Schlüssel-Ableitung mit Selbsttest und Rückfall auf noble; Datei-Import async.
 * Der native Weg wird hier mit node:crypto (OpenSSL) nachgebildet – der echte Bouncy-Castle-Differenztest
 * (5684 Fälle, bit-gleich) liegt in den Prüfprotokollen; im Gerät prüft der Selbsttest feste Prüfwerte.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import nodeCrypto from 'node:crypto';
import {
  decryptSeed, decryptSeedAsync, encryptSeed, encryptSeedAsync, kdfStats, nativeKdfState, setNativeKdf, scryptBytesAsync, type NativeKdf,
} from '../src/services/crypto';
import { parseImportFile, parseImportFileAsync } from '../src/services/importFile';
import { deriveAddress } from '../src/services/wallet';
import { scrypt } from '@noble/hashes/scrypt.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

const root = path.join(__dirname, '..');
const R = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'; // öffentlicher Testvektor
const PW = 'test-passwort-r3-ä€';

// Nachbildung der Brücke: Bytes rein (Kopie wie Expo), Bytes raus – wie KallubiKdfModule.kt nach Karl-OK B5
const nodeNative = (): NativeKdf & { calls: number } => {
  const o = {
    calls: 0,
    async scrypt(pw: Uint8Array, salt: Uint8Array, log2n: number, r: number, p: number, dk: number) {
      o.calls++;
      assert.ok(pw instanceof Uint8Array && salt instanceof Uint8Array, 'Bytes über die Brücke, kein Text');
      const c = Buffer.from(pw);
      try { return new Uint8Array(nodeCrypto.scryptSync(c, Buffer.from(salt), dk, { N: 2 ** log2n, r, p, maxmem: 256 * 1024 * 1024 })); } finally { c.fill(0); }
    },
    async pbkdf2Sha256(pw: Uint8Array, salt: Uint8Array, c: number, dk: number) {
      o.calls++;
      assert.ok(pw instanceof Uint8Array && salt instanceof Uint8Array, 'Bytes über die Brücke, kein Text');
      return new Uint8Array(nodeCrypto.pbkdf2Sync(Buffer.from(pw), Buffer.from(salt), c, dk, 'sha256'));
    },
  };
  return o;
};

test('Selbsttest-Prüfwerte = noble (gleiche Ableitung)', () => {
  const src = R('src/services/crypto.ts');
  const pw = utf8ToBytes('kallubi-selftest-ä€');
  const salt = Uint8Array.from({ length: 16 }, (_, i) => i);
  const s = bytesToHex(scrypt(pw, salt, { N: 1024, r: 8, p: 1, dkLen: 32 }));
  const p = bytesToHex(pbkdf2(sha256, pw, salt, { c: 1000, dkLen: 32 }));
  assert.ok(src.includes(`'${s}'`), 'KAT scrypt');
  assert.ok(src.includes(`'${p}'`), 'KAT pbkdf2');
});

test('Nativ: v4 gegenseitig lesbar mit noble (alt ↔ neu), v3 (PBKDF2) lesbar, falsches Passwort erkannt', async () => {
  const n = nodeNative();
  setNativeKdf(n);
  const before = kdfStats.native;
  const a = await encryptSeedAsync(SEED, PW);
  assert.equal(nativeKdfState(), 'ok');
  assert.ok(kdfStats.native > before, 'nativer Weg benutzt');
  assert.match(a, /^v4:15:8:1:/);
  assert.equal(decryptSeed(a, PW), SEED, 'noble (sync) liest nativ geschriebene Datei');
  const old = encryptSeed(SEED, PW);
  assert.equal(await decryptSeedAsync(old, PW), SEED, 'nativ liest noble-Datei');
  const v3 = encryptSeed(SEED, PW, 'pbkdf2');
  assert.equal(await decryptSeedAsync(v3, PW), SEED, 'nativ liest altes v3');
  await assert.rejects(() => decryptSeedAsync(a, PW + 'x'), /Falsches Passwort/);
  setNativeKdf(null);
});

test('Rückfall: Modul fehlt / wirft / falsches Ergebnis / Selbsttest falsch → noble, Ergebnis gleich', async () => {
  const blob = encryptSeed(SEED, PW);
  setNativeKdf(null);
  assert.equal(nativeKdfState(), 'none');
  assert.equal(await decryptSeedAsync(blob, PW), SEED);
  // wirft nach bestandenem Selbsttest
  const n = nodeNative(); let fail = false;
  setNativeKdf({ scrypt: (...a) => (fail ? Promise.reject(new Error('OOM')) : n.scrypt(...a)), pbkdf2Sha256: (...a) => n.pbkdf2Sha256(...a) });
  assert.equal(await decryptSeedAsync(blob, PW), SEED);
  fail = true; const e0 = kdfStats.nativeErrors;
  assert.equal(await decryptSeedAsync(blob, PW), SEED, 'Fehler im nativen Aufruf → noble');
  assert.ok(kdfStats.nativeErrors > e0);
  // Unsinn statt Bytes (Text, falsche Länge)
  setNativeKdf({ scrypt: async () => 'zz' as any, pbkdf2Sha256: async () => new Uint8Array(3) });
  assert.equal(await decryptSeedAsync(blob, PW), SEED);
  assert.equal(nativeKdfState(), 'off', 'Selbsttest fehlgeschlagen → nativ aus');
  // Selbsttest gut, danach falsche Länge
  let calls = 0;
  setNativeKdf({ scrypt: async (...a) => (++calls > 1 ? new Uint8Array(31) : n.scrypt(...a)), pbkdf2Sha256: (...a) => n.pbkdf2Sha256(...a) });
  assert.equal(await decryptSeedAsync(blob, PW), SEED);
  setNativeKdf(null);
});

test('Differenz nativ (OpenSSL-Nachbildung) vs noble: 300 Zufallsfälle bit-gleich', async () => {
  const n = nodeNative(); setNativeKdf(n);
  for (let i = 0; i < 300; i++) {
    const pw = nodeCrypto.randomBytes(nodeCrypto.randomInt(0, 60)); const salt = nodeCrypto.randomBytes(nodeCrypto.randomInt(0, 65));
    const log2n = 10 + (i % 3);
    const a = await scryptBytesAsync(pw, salt, log2n, 8, 1);
    assert.equal(bytesToHex(a), bytesToHex(scrypt(pw, salt, { N: 2 ** log2n, r: 8, p: 1, dkLen: 32 })));
  }
  setNativeKdf(null);
});

test('Punkt 5: Datei-Import async = sync (Android-Datei, altes v3, Desktop-Datei, falsches Passwort)', async () => {
  const addr = deriveAddress(SEED, "m/44'/0'/0'/0/0", '');
  const pack = JSON.stringify({ mnemonic: SEED, passphrase: '' });
  const file = JSON.stringify([
    { address: addr, path: "m/44'/0'/0'/0/0", encryptedMnemonic: encryptSeed(pack, PW), name: 'A' },
  ]);
  const s = parseImportFile(file, PW, []);
  const a = await parseImportFileAsync(file, PW, []);
  assert.equal(a.wallets.length, 1); assert.equal(a.wallets[0].address, s.wallets[0].address);
  assert.equal(a.wallets[0].encryptedMnemonic, s.wallets[0].encryptedMnemonic);
  const v3 = JSON.stringify({ address: addr, path: "m/44'/0'/0'/0/0", encryptedMnemonic: encryptSeed(pack, PW, 'pbkdf2') });
  const b = await parseImportFileAsync(v3, PW, []);
  assert.match(b.wallets[0].encryptedMnemonic, /^v4:/, 'v3 → v4 umgeschlüsselt');
  assert.equal(decryptSeed(b.wallets[0].encryptedMnemonic, PW), pack);
  await assert.rejects(() => parseImportFileAsync(file, 'falsch-falsch', []), /Eintrag 1: Falsches Passwort oder beschädigte Datei/);
  // Desktop-Datei (v2: scrypt N=2^15)
  const salt = nodeCrypto.randomBytes(16), iv = nodeCrypto.randomBytes(12);
  const key = nodeCrypto.scryptSync(PW, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  const c = nodeCrypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify({ mnemonic: SEED, passphrase: '', address: addr, derivationMode: 'bip44', derivationPath: "m/44'/0'/0'/0/0" })), c.final()]);
  const d = JSON.stringify({ v: 2, salt: salt.toString('hex'), iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), data: data.toString('hex') });
  for (const nat of [null, nodeNative()]) {
    setNativeKdf(nat);
    const r = await parseImportFileAsync(d, PW, []);
    assert.equal(r.wallets[0].address, addr);
    assert.equal(decryptSeed(r.wallets[0].encryptedMnemonic, PW), JSON.stringify({ mnemonic: SEED, passphrase: '' }));
  }
  setNativeKdf(null);
  assert.ok(!R('src/context/WalletContext.tsx').includes('parseImportFile('), 'App nutzt nur noch die async-Fassung');
  assert.ok(!R('src/app/(tabs)/more.tsx').includes('parseImportFile('));
});

test('Natives Modul: feste BC-Version, Prüfsumme hinterlegt, Grenzen, Hintergrund-Faden, Installation beim Start', () => {
  const g = R('modules/kallubi-kdf/android/build.gradle');
  assert.match(g, /implementation 'org\.bouncycastle:bcprov-jdk18on:1\.84'/); // Karl-OK B9
  assert.match(R('security/BC-JAR.sha256'), /^64d6c5a6121fcd927152dd182cbed39afe0fda641a970d9bcc0c9cb1858b2731 {2}bcprov-jdk18on-1\.84\.jar/);
  const k = R('modules/kallubi-kdf/android/src/main/java/de/kallubi/kdf/KallubiKdfModule.kt');
  assert.match(k, /log2n in 10\.\.17 && r == 8 && p == 1/);
  assert.match(k, /Dispatchers\.Default/);
  assert.match(k, /Arrays\.fill\(pw, 0\)/);
  assert.match(R('src/app/_layout.tsx'), /installNativeKdf\(\)/);
  assert.match(R('src/services/nativeKdf.ts'), /requireOptionalNativeModule<Mod>\('KallubiKdf'\)/);
});

test('Punkt 3: Auto-Sperre pausiert während Ableitung (Zähler), Hintergrund-Sperre unverändert', async () => {
  const { kdfRunning } = await import('../src/services/crypto');
  const { setActivityHandler } = await import('../src/services/activity');
  let notes = 0; setActivityHandler(() => { notes++; });
  assert.equal(kdfRunning(), false);
  const p = encryptSeedAsync(SEED, PW);
  assert.equal(kdfRunning(), true, 'läuft');
  await p;
  assert.equal(kdfRunning(), false);
  assert.ok(notes >= 1, 'Ende der Ableitung zählt als Bedienung');
  setActivityHandler(() => {});
  const w = R('src/context/WalletContext.tsx');
  assert.match(w, /if \(kdfRunning\(\)\) \{ lastActive\.current = Date\.now\(\); return; \}/);
  // 1.0.4 (11.12.2026): Hintergrund-Sperre wurde verschärft – beim Verlassen der App jetzt SOFORT (services/appLock.ts, Test relock-backup-2026-12-11)
  assert.match(w, /if \(relock\.current\.onBackground\(ctx\(\)\) === 'lock'\) lockForAppSwitch\(\);/, 'Hintergrund-Sperre bleibt (jetzt sofort)');
});

test('Punkt 13: Offline-Mainnet hinter App-Schalter (ab 1.0.5 Standard AN, mit =0 aus), eigener Mainnet-Hinweis', async () => {
  const { offlineNetworkAllowed } = await import('../src/services/offline/net');
  assert.equal(offlineNetworkAllowed('main'), true, 'Standard AN (1.0.5)');
  assert.equal(offlineNetworkAllowed('test'), true, 'Testnet weiter voll');
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['-e', "require('./scripts/ts-register');const n=require('./src/services/offline/net.ts');console.log(n.offlineNetworkAllowed('main'))"],
    { cwd: root, env: { ...process.env, EXPO_PUBLIC_KALLUBI_OFFLINE_MAINNET: '0' } }).toString().trim();
  assert.equal(out, 'false', 'mit EXPO_PUBLIC_KALLUBI_OFFLINE_MAINNET=0 gesperrt');
  const ad = R('src/services/offline/adapters.ts');
  assert.match(ad, /const keyFor = \(net: 'main' \| 'test'\) => \(net === 'main' \? DISCLAIMER_KEY \+ '\.main' : DISCLAIMER_KEY\)/, 'eigene Zustimmung fürs Mainnet');
  assert.match(R('src/features/offline/OfflineScreen.tsx'), /offlineDisclaimerAccepted\(undefined, net\)/);
  assert.match(R('src/features/offline/strings.ts'), /Mainnet = ECHTES Geld/);
  for (const f of ['scripts/build-release-apk.sh']) if (fs.existsSync(path.join(root, f))) assert.doesNotMatch(R(f), /OFFLINE_MAINNET=0/);
});
