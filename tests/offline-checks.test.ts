import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setActiveNetwork } from '../src/services/network';
import { assertSameNetwork, maxSendSatsFor, offlineNetworkAllowed, protocolNet } from '../src/services/offline/net';
import { OFFLINE_STRINGS, offlineErrorText, ot, setOfflineNetwork } from '../src/features/offline/strings';
import { MAINNET_ENABLED, limitsFor } from '../src/vendor/kallubi-offline/kallubi-offline';

const root = path.join(__dirname, '..');
const walk = (d: string): string[] => fs.readdirSync(d).flatMap((f) => { const p = path.join(d, f); return fs.statSync(p).isDirectory() ? walk(p) : [p]; });

test('Prüfung: Mainnet freigegeben (2.12.2026) – nur gleiches Netz wie die Wallet; keine Betragsgrenze, Gebühren-Obergrenze 0,001 BSV', () => {
  assert.equal(MAINNET_ENABLED, true);
  assert.equal(offlineNetworkAllowed('test'), true);
  // 1.0.5: App-Schalter OFFLINE_MAINNET Standard AN → Mainnet freigegeben (Protokoll + App); gleiches Netz Pflicht
  assert.equal(offlineNetworkAllowed('main'), true);
  assert.doesNotThrow(() => assertSameNetwork('mainnet', 'main'));
  assert.equal(limitsFor('mainnet').maxFeeSats, 100_000n);
  assert.equal(limitsFor('mainnet').maxSendSats, 2_100_000_000_000_000n);
  assert.throws(() => assertSameNetwork('testnet', 'main'), /NET_MISMATCH/);
  assert.throws(() => assertSameNetwork('mainnet', 'test'), /NET_MISMATCH/);
  assert.throws(() => assertSameNetwork('regtest', 'test'), /NET_MISMATCH/);
  assert.doesNotThrow(() => assertSameNetwork('testnet', 'test'));
  assert.equal(protocolNet('main'), 'mainnet');
  assert.equal(protocolNet('test'), 'testnet');
  assert.equal(maxSendSatsFor('test'), limitsFor('testnet').maxSendSats);
  assert.equal(maxSendSatsFor('main'), 2_100_000_000_000_000n, 'Mainnet: keine Betragsgrenze');
  setActiveNetwork('main');
});

test('Prüfung: Texte wechseln im Mainnet-Modus auf die Mainnet-Formulierung (nur wenn freigegeben), nie umgekehrt', () => {
  setOfflineNetwork('test');
  assert.match(ot('EN', 'disclaimerBody'), /Test coins only/);
  setOfflineNetwork('main');
  assert.match(ot('EN', 'disclaimerBody'), /REAL money/);
  assert.match(ot('DE', 'disclaimerBody'), /ECHTES Geld/);
  assert.match(ot('EN', 'badge'), /MAINNET/);
  assert.match(ot('EN', 'to'), /MAINNET/);
  assert.match(ot('EN', 'betaLimit', { max: '0.1' }), /0\.1 BSV/);
  setOfflineNetwork('test');
  assert.doesNotMatch(ot('EN', 'badge'), /MAINNET/);
  // jede Main-Variante hat ein Gegenstück ohne Suffix und DE+EN
  for (const k of Object.keys(OFFLINE_STRINGS)) if (k.endsWith('Main')) assert.ok(k.slice(0, -4) in OFFLINE_STRINGS, k);
});

test('Prüfung: jeder Fehlercode des gemeinsamen Protokolls, den die Wallet-Oberfläche erreichen kann, hat einen übersetzten Text', () => {
  const bundle = fs.readFileSync(path.join(root, 'src/vendor/kallubi-offline/kallubi-offline.js'), 'utf8');
  const codes = new Set([...bundle.matchAll(/new KsError\("([A-Z_]+)"/g)].map((m) => m[1] as string));
  const signerOnly = new Set(['BLOCKED', 'REPLAY', 'SELF_CHECK', 'NOT_OUR_INPUT', 'BAD_KEY', 'RANGE']); // nur im Signer erreichbar
  const missing = [...codes].filter((c) => !signerOnly.has(c) && !(`e_${c}` in OFFLINE_STRINGS));
  assert.deepEqual(missing, []);
  // und die Texte verraten nie interne Meldungen
  assert.match(offlineErrorText('EN', Object.assign(new Error('secret internal detail'), { code: 'BAD_FORMAT' })), /invalid or damaged/);
});

test('Prüfung: Offline-Code nutzt weder Zwischenablage, Teilen, Links, Konsole noch Alarme (kein Leck von Adressen/Beträgen/Wörtern)', () => {
  const files = [...walk(path.join(root, 'src/features/offline')), ...walk(path.join(root, 'src/services/offline')), path.join(root, 'src/app/offline.tsx')].filter((f) => /\.(ts|tsx)$/.test(f));
  assert.ok(files.length >= 6);
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(t, /Clipboard|expo-clipboard|Share\.share|Linking|openURL|console\.(log|info|debug|warn|error)|\balert\s*\(|AsyncStorage/, path.relative(root, f));
    if (/localStorage/.test(t)) assert.match(t, /Platform\.OS === 'web'\) return globalThis\.localStorage/, 'localStorage nur im Web-Prüfstand: ' + path.relative(root, f));
    assert.doesNotMatch(t, /mnemonic|seed|privateKey|PrivateKey|\bWIF\b/i, path.relative(root, f));
  }
});

test('Prüfung: der Offline-Bildschirm läuft in der Activity mit FLAG_SECURE und Tippschutz (kein Screenshot, keine Overlays)', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  const plugins = JSON.stringify(app.expo.plugins);
  assert.match(plugins, /with-flag-secure/);
  assert.match(plugins, /with-touch-guard/);
  const screen = fs.readFileSync(path.join(root, 'src/features/offline/OfflineScreen.tsx'), 'utf8');
  assert.match(screen, /useObscuredTouchGuard\(true\)/);
  const plugin = fs.readFileSync(path.join(root, 'plugins/with-flag-secure.js'), 'utf8');
  assert.match(plugin, /FLAG_SECURE/);
  assert.doesNotMatch(plugin, /clearFlags/);
});

test('Prüfung: Anbietername steht in keinem sichtbaren Offline-Text', () => {
  for (const [k, v] of Object.entries(OFFLINE_STRINGS)) for (const s of v as readonly string[]) assert.doesNotMatch(s, /whatsonchain|\bwoc\b/i, k);
});
