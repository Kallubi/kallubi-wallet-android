/**
 * Vollprüfung 1.0.4 (30.11.2026) – Wiederherstellung (Recovery) als eigene Matrix, Android = Desktop, plus V-01 (Zwischenablage).
 * Nur Wegwerf-Seeds (zur Laufzeit erzeugt) und „abandon … about“. Kein Netz. Es wird KEIN Seed ausgegeben.
 * Desktop-Quelle: KALLUBI_DESKTOP oder Nachbarordner (siehe _desktop.ts). Fehlt sie, schlägt dieser Test FEHL (kein stilles Überspringen).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createMnemonic } from '../src/services/wallet';
import { FAMILIES, HdDeriver, SINGLE_PATHS, detectInput, cleanSeedText } from '../src/services/restore';
import { looksLikeSecret } from '../src/services/secretLike';
import { desktopFile } from './_desktop';

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const dsc = desktopFile('wallet-seedcheck.cjs', true);
const need = (t: { diagnostic: (s: string) => void }) => { assert.ok(dsc, 'Desktop-Quelle fehlt – Paritätstest darf nicht still übersprungen werden (KALLUBI_DESKTOP setzen)'); t.diagnostic('Desktop: ' + path.dirname(dsc as string)); };
const D = () => ({
  seed: require(dsc as string),
  derive: require(path.join(path.dirname(dsc as string), 'wallet-derive.cjs')),
  guard: require(path.join(path.dirname(dsc as string), 'wallet-guard.cjs')),
  paths: require(path.join(path.dirname(dsc as string), 'wallet-paths.cjs')),
  pkgVersion: JSON.parse(fs.readFileSync(path.join(path.dirname(dsc as string), 'package.json'), 'utf8')).version,
});
const WL: string[] = dsc ? require(path.join(path.dirname(dsc as string), 'node_modules', 'bip39')).wordlists.english : [];

/** Varianten, die ein echter Nutzer eintippen/einfügen könnte. Liefert [Name, Text, erwartet gültig?] (null = egal, nur Parität). */
function variants(m: string): [string, string, boolean | null][] {
  const w = m.split(' ');
  const swapIdx = 3;
  const swapped = w.slice(); [swapped[swapIdx], swapped[swapIdx + 1]] = [swapped[swapIdx + 1], swapped[swapIdx]];
  const typo = w.slice(); typo[2] = typo[2].slice(0, -1) + (typo[2].endsWith('x') ? 'y' : 'x');
  const notWord = w.slice(); notWord[5] = 'bitcoin';
  // ungültige Prüfsumme: letztes Wort durch ein anderes Listenwort ersetzen, bis die Prüfsumme sicher falsch ist
  const bad = w.slice();
  for (const cand of WL) { bad[bad.length - 1] = cand; if (!D().seed.checkSeed(bad.join(' ')).ok) break; }
  return [
    ['exakt', m, true],
    ['GROSSBUCHSTABEN', m.toUpperCase(), true],
    ['Gemischt', w.map((x, i) => (i % 2 ? x.toUpperCase() : x)).join(' '), true],
    ['Leerzeichen/Tabs/Zeilen', '  ' + w.join('   \t ') + ' \n', true],
    ['eine Zeile je Wort', w.join('\n'), true],
    ['nummerierte Liste', w.map((x, i) => (i + 1) + '. ' + x).join(' '), true],
    ['Kommas', w.join(', '), true],
    ['Tippfehler', typo.join(' '), false],
    ['falsches Wort', notWord.join(' '), false],
    ['falsche Reihenfolge', swapped.join(' '), null], // Prüfsumme fängt das meist (15/16) – sonst andere Wallet (s. u.)
    ['unvollständig (−1 Wort)', w.slice(0, -1).join(' '), false],
    ['ein Wort zu viel', w.concat(['abandon']).join(' '), false],
    ['ungültige Prüfsumme', bad.join(' '), false],
    ['nur halber Seed', w.slice(0, 6).join(' '), false],
    ['Zero-Width im Wort', w.map((x, i) => (i === 1 ? x[0] + '\u200b' + x.slice(1) : x)).join(' '), false],
    ['Vollbreit-Buchstaben', w.map((x, i) => (i === 0 ? x.replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)) : x)).join(' '), false],
    ['leer', '', false],
    ['riesig (10 000 Wörter)', Array(10000).fill('abandon').join(' '), false],
  ];
}

test('Vollprüfung Recovery: Desktop-Quelle ist dieselbe Version 1.0.5 (kein alter Nachbar-Zweig)', (t) => {
  need(t);
  assert.equal(D().pkgVersion, '1.0.5');
  const own = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8')).expo.version;
  assert.equal(own, '1.0.5');
});

test('Vollprüfung Recovery: Eingabe-Matrix 12/24 Wörter – Android entscheidet wie Desktop, erwartetes Ergebnis', (t) => {
  need(t);
  const d = D();
  let n = 0;
  for (const words of [12, 24] as const) {
    for (let k = 0; k < 6; k++) {
      const m = k === 0 && words === 12 ? ABANDON : createMnemonic(words);
      for (const [name, text, expect] of variants(m)) {
        const a = detectInput(text);
        const aOk = a.kind === 'seed';
        const dr = text.length > 600 ? { ok: false } : d.seed.checkSeed(text);
        assert.equal(aOk, !!dr.ok, `${words} Wörter / ${name}: Android ${a.kind} ≠ Desktop ${dr.ok}`);
        // Ausnahme (dokumentiert, V-P3): ein unvollständiger BIP39-Seed kann zufällig (≈1/256) ein gültiger ElectrumSV-Standard-Seed sein
        if (expect !== null && !(expect === false && a.seedType === 'electrum')) assert.equal(aOk, expect, `${words} Wörter / ${name}: erwartet ${expect}`);
        if (a.seedType === 'electrum' && expect === false) t.diagnostic(`${words}/${name}: zufällig ElectrumSV-Standard-Seed`);
        if (aOk && expect === true) {
          assert.equal(a.seed, m, `${name}: bereinigter Seed = Original (Android)`);
          assert.equal(d.seed.cleanSeedText(text), m, `${name}: bereinigter Seed = Original (Desktop)`);
        }
        n++;
      }
    }
  }
  t.diagnostic('Fälle: ' + n);
});

test('Vollprüfung Recovery: falsche Reihenfolge mit zufällig gültiger Prüfsumme → andere Adresse (nie die echte Wallet „halb“)', (t) => {
  need(t);
  let validSwaps = 0;
  for (let k = 0; k < 400; k++) {
    const m = createMnemonic(12);
    const w = m.split(' '); [w[0], w[1]] = [w[1], w[0]];
    const s = w.join(' ');
    const di = detectInput(s);
    if (s === m || di.kind !== 'seed' || di.seedType !== 'bip39') continue;
    validSwaps++;
    assert.notEqual(new HdDeriver(s, '', 'test').address("m/44'/236'/0'/0/0"), new HdDeriver(m, '', 'test').address("m/44'/236'/0'/0/0"));
  }
  t.diagnostic('gültige Vertauschungen (erwartet ~1/16): ' + validSwaps + '/400');
  assert.ok(validSwaps < 80);
});

test('Vollprüfung Recovery: jede Wallet-Familie + Einzelpfade, 12/24 Wörter, mit/ohne Passphrase, Main+Test – Android = Desktop', (t) => {
  need(t);
  const d = D();
  let n = 0;
  const seeds = [ABANDON, createMnemonic(12), createMnemonic(24)];
  for (const m of seeds) {
    for (const pp of ['', 'TREZOR', ' leer ', 'Straße 🔑']) {
      for (const net of ['main', 'test'] as const) {
        const hd = new HdDeriver(m, pp, net);
        for (const f of FAMILIES.filter((x) => x.seed !== 'electrum')) {
          for (const ch of f.chains) {
            for (const i of [0, 1, 19]) {
              const p = `${f.base}/${ch}/${i}`;
              assert.equal(hd.address(p), d.derive.deriveBip32(m, pp, p, net).address, `${f.id} ${p} ${net}`);
              n++;
            }
          }
        }
        for (const sp of SINGLE_PATHS) {
          assert.equal(hd.address(sp), d.derive.deriveBip32(m, pp, sp, net).address, `single ${sp} ${net}`);
          n++;
        }
      }
    }
  }
  t.diagnostic('Adress-Vergleiche: ' + n);
});

test('Vollprüfung Recovery: Wallet-Typen-Tabelle Android = Desktop (gleiche Basis-Pfade)', (t) => {
  need(t);
  const dBases = new Set(D().paths.TEMPLATES.filter((x: { kind: string }) => x.kind === 'account').map((x: { base: string }) => x.base));
  const aBases = new Set(FAMILIES.map((f) => f.base));
  assert.deepEqual([...aBases].sort(), [...dBases].sort());
});

test('V-01: Seed mit Tippfehler / 1–2 falschen Wörtern gilt als Geheimnis (Zwischenablage wird geleert) – Android = Desktop', (t) => {
  need(t);
  const g = D().guard;
  for (let k = 0; k < 30; k++) {
    const m = createMnemonic(k % 2 ? 24 : 12);
    for (const [name, text, expect] of variants(m)) {
      if (text.length > 5000) continue;
      const a = looksLikeSecret(text), dd = g.isSecretLike(text);
      assert.equal(a, dd, `${name}: Android ${a} ≠ Desktop ${dd}`);
      if (['exakt', 'Tippfehler', 'falsches Wort', 'falsche Reihenfolge', 'unvollständig (−1 Wort)', 'ungültige Prüfsumme', 'nummerierte Liste', 'Kommas'].includes(name)) assert.equal(a, true, `${name} muss als Geheimnis gelten`);
    }
  }
  // keine Fehlalarme für das, was die App selbst kopiert oder Nutzer typischerweise kopieren
  const harmless = ['1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA', 'mnfJXtP8zoqiVoYwoVc7rjXbdum38QtsA9',
    'bitcoin:1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA?amount=0.1', 'Hallo, das ist eine ganz normale Nachricht an dich.',
    'please send the invoice to my office before friday thanks a lot', 'abandon ability able about above absent'];
  for (const h of harmless) { assert.equal(looksLikeSecret(h), false, h); assert.equal(g.isSecretLike(h), false, h); }
});

test('V-01: Desktop leert die Zwischenablage schon beim Prüfen/Abbrechen, Android beim Eingeben/Verlassen (Quelltext)', () => {
  const main = fs.readFileSync(path.join(path.dirname(dsc as string), 'main.js'), 'utf8');
  assert.match(main, /'wallets:checkSeed'[\s\S]{0,400}clearClipboardIfSecret\(\)/);
  assert.match(main, /'wallets:scanCancel'[\s\S]{0,200}clearClipboardIfSecret\(\)/);
  const r = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'restore.tsx'), 'utf8');
  assert.match(r, /seedWordCount < 11\) return;[\s\S]{0,200}clearClipboardIfSecret\(looksLikeSecret\)/);
  assert.match(r, /useEffect\(\(\) => \(\) => \{ clearClipboardIfSecret\(looksLikeSecret\)/);
  assert.equal(cleanSeedText('1. a 2. b'), 'a b');
});

// ---------- V-03: Kaufen (Swap) – Android prüft Proxy-Antworten so streng wie Desktop ----------
import { checkCreated as aCheckCreated, buildCreate as aBuild, createSwapClient as aClient, SWAP_MAX_RESPONSE } from '../src/services/swap';
import { trMsg } from '../src/i18n/errors';
const OWN = '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA';
test('V-03: checkCreated – böse Proxy-Antworten werden auf Android genau wie auf Desktop abgelehnt', (t) => {
  need(t);
  const dsw = require(path.join(path.dirname(dsc as string), 'wallet-swap.cjs'));
  const reqs = [
    aBuild({ from: 'btc', to: 'bsv', amount: '0.001', refundAddress: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }, OWN, 'main'),
    aBuild({ from: 'eth', to: 'bsv', amount: '0.5', refundAddress: '0x52908400098527886E0F7030069857D2E4169EE7' }, OWN, 'main'),
    aBuild({ from: 'usdt-trc20', to: 'bsv', amount: '25', refundAddress: 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW' }, OWN, 'main'), // RC1: Rückerstattung Pflicht
  ];
  const good = (r: any) => ({ id: 'ABCDEFGH1234', from: r.from, to: r.to, payinAddress: r.from === 'btc' ? 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh' : r.from === 'eth' ? '0x000000000000000000000000000000000000dEaD' : 'TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW', payoutAddress: r.address, refundAddress: r.refundAddress, payinExtraId: null });
  const evil: [string, (r: any) => any][] = [
    ['gut', (r) => good(r)],
    ['gut, Rückerstattung leer zurück', (r) => ({ ...good(r), refundAddress: '' })],
    ['gut, ETH-Rückerstattung andere Schreibweise', (r) => ({ ...good(r), refundAddress: /^0x/i.test(r.refundAddress) ? String(r.refundAddress).toLowerCase() : r.refundAddress })], // RC1: Base58 ist schreibweise-genau
    ['fremde Auszahlung', (r) => ({ ...good(r), payoutAddress: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' })],
    ['fremde Rückerstattung', (r) => ({ ...good(r), refundAddress: r.from === 'btc' ? '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' : r.from === 'eth' ? '0x1111111111111111111111111111111111111111' : 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' })],
    ['falsches Paar (to)', (r) => ({ ...good(r), to: 'btc' })],
    ['falsches Paar (from)', (r) => ({ ...good(r), from: 'ltc' })],
    ['Einzahlung falsches Format', (r) => ({ ...good(r), payinAddress: 'not-an-address' })],
    ['Einzahlung fehlt', (r) => ({ ...good(r), payinAddress: '' })],
    ['Zusatz-ID mit Steuerzeichen', (r) => ({ ...good(r), payinExtraId: 'memo\u0000<script>' })],
    ['Zusatz-ID zu lang', (r) => ({ ...good(r), payinExtraId: 'x'.repeat(65) })],
    ['Zusatz-ID Zahl', (r) => ({ ...good(r), payinExtraId: 12345 })],
    ['ID kaputt', (r) => ({ ...good(r), id: '../../x' })],
    ['leer', () => null],
  ];
  let n = 0;
  for (const r of reqs) for (const [name, mk] of evil) {
    const res = mk(r);
    let a = 'ok', d = 'ok';
    try { aCheckCreated(res, r); } catch (e: any) { a = e.message; }
    try { dsw.checkCreated(res, r); } catch (e: any) { d = e.message; }
    assert.equal(a, d, `${r.from} / ${name}: Android „${a}“ ≠ Desktop „${d}“`);
    if (!name.startsWith('gut')) assert.notEqual(a, 'ok', `${r.from} / ${name} muss abgelehnt werden`);
    else assert.equal(a, 'ok', `${r.from} / ${name} muss angenommen werden`);
    n++;
  }
  t.diagnostic('Fälle: ' + n);
});
test('V-03: Swap-Client – riesige Antwort, HTML-Fehlertext, Zeitlimit beim Lesen: Android = Desktop', async (t) => {
  need(t);
  const dsw = require(path.join(path.dirname(dsc as string), 'wallet-swap.cjs'));
  const mk = (status: number, body: string, hdr: Record<string, string> = {}) => async () => ({ ok: status < 400, status, headers: { get: (k: string) => hdr[k.toLowerCase()] ?? null }, text: async () => body, json: async () => JSON.parse(body) });
  const cases: [string, any][] = [
    ['zu groß (Header)', mk(200, '{}', { 'content-length': String(SWAP_MAX_RESPONSE + 1) })],
    ['zu groß (Inhalt)', mk(200, ' '.repeat(SWAP_MAX_RESPONSE + 1))],
    ['HTML-Fehler', mk(502, '<html>bad gateway</html>')],
    ['Fehlertext mit <b> und Steuerzeichen', mk(500, JSON.stringify({ ok: false, error: 'upstream_error', message: '<b>x</b>\u0007y' }))],
    ['Fehlercode zu lang', mk(400, JSON.stringify({ ok: false, error: 'e'.repeat(500) }))],
    ['kein JSON', mk(200, 'nope')],
  ];
  for (const [name, f] of cases) {
    let a = '', d = '';
    try { await aClient(f as any, 'https://swap.kallubi-bsv-explorer.de/v1').quote('btc', 'bsv', '0.1'); a = 'ok'; } catch (e: any) { a = e.message; }
    try { await dsw.createClient('https://swap.kallubi-bsv-explorer.de/v1', f).quote('btc', 'bsv', '0.1'); d = 'ok'; } catch (e: any) { d = e.message; }
    assert.equal(a, d, `${name}: Android „${a}“ ≠ Desktop „${d}“`);
    assert.ok(!/<b>|\u0007/.test(a), name);
  }
  assert.match(trMsg('EN', 'Antwort zu groß'), /too large/);
  assert.match(trMsg('EN', 'Swap: Rückerstattungsadresse stimmt nicht – abgebrochen'), /refund address/);
  // V-04: genaue Sicherheitsmeldungen werden nicht mehr von der Sammelregel verdeckt
  assert.match(trMsg('EN', 'Swap: Auszahlungsadresse stimmt nicht – abgebrochen'), /payout address does not match/);
  assert.match(trMsg('EN', 'Swap: ungültige Antwort'), /invalid response/);
  assert.match(trMsg('EN', 'Swap: Einzahlungsadresse passt nicht zur Coin – abgebrochen'), /unexpected answer/);
  assert.match(trMsg('EN', 'Swap: irgendwas_neues'), /not possible right now/);
  assert.match(trMsg('EN', 'Swap: rate_limited'), /Too many requests/);
});
