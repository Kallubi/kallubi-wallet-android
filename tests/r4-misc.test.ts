/** r4 – Theme-Kontrast, Fiat (EUR/USD), Standardwährung, Haftungshinweis, Pfad-Konsistenz der Wiederherstellung. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { contrast, darkColors, lightColors } from '../src/theme/kallubi';
import { formatFiat, parsePrices, parseWocUsd, satsToFiatText, fiatToSats , defaultCurrency } from '../src/services/fiat';
import { LEGAL, disclaimerMarkdown, DISCLAIMER_VERSION, SUPPORT_X_URL } from '../src/config/legal';
import { deriveAddress } from '../src/services/wallet';
import { HdDeriver, FAMILIES, SINGLE_PATHS } from '../src/services/restore';

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

test('Theme: Lesbarkeit (Kontrast ≥ 4,5:1) in Dunkel und Hell', () => {
  for (const [name, p] of [['dark', darkColors], ['light', lightColors]] as const) {
    for (const k of ['text', 'muted', 'goldText', 'danger', 'ok'] as const) assert.ok(contrast(p[k], p.bg) >= 4.5, `${name} ${k} auf bg: ${contrast(p[k], p.bg).toFixed(2)}`);
    assert.ok(contrast(p.text, p.card) >= 4.5, name + ' text auf card');
    assert.ok(contrast(p.onGold, p.gold) >= 4.5, `${name} onGold auf gold: ${contrast(p.onGold, p.gold).toFixed(2)}`);
  }
});

test('Fiat: EUR und USD, DE/EN-Format, Kurs-Prüfung', () => {
  const pr = parsePrices({ 'bitcoin-cash-sv': { eur: 20, usd: 23.5 } }, 1)!;
  assert.deepEqual(pr, { EUR: 20, USD: 23.5, at: 1, source: 'coingecko' });
  assert.equal(satsToFiatText(150_000_000, pr, 'EUR', 'DE'), '30,00 €');
  assert.equal(satsToFiatText(150_000_000, pr, 'USD', 'EN'), '$35.25');
  assert.equal(satsToFiatText(1_234_567_890_000, pr, 'EUR', 'DE'), '246.913,58 €');
  assert.equal(satsToFiatText(1, null, 'EUR', 'DE'), null);
  assert.equal(formatFiat(0.00004, 'USD', 'EN'), '$0.0001'.replace('$0.0001', '< $0.0001'));
  assert.equal(parsePrices({ 'bitcoin-cash-sv': { eur: -1, usd: 2 } }), null);
  assert.equal(parsePrices({ 'bitcoin-cash-sv': { eur: 'x', usd: 2 } }), null);
  assert.equal(parsePrices(null), null);
  assert.equal(fiatToSats(23.5, pr, 'USD'), 100_000_000);
  const w = parseWocUsd({ rate: 41.37 }, 2)!;
  assert.deepEqual(w, { EUR: null, USD: 41.37, at: 2, source: 'woc' });
  assert.equal(satsToFiatText(1e8, w, 'EUR', 'DE'), null);
  assert.equal(satsToFiatText(1e8, w, 'USD', 'EN'), '$41.37');
  assert.equal(parseWocUsd({ rate: 0 }), null);
});

test('Währung: Standard nach Gerätesprache (de → EUR, sonst USD)', () => {
  assert.equal(defaultCurrency('de-DE'), 'EUR');
  assert.equal(defaultCurrency('de'), 'EUR');
  assert.equal(defaultCurrency('de-AT'), 'EUR');
  assert.equal(defaultCurrency('en-US'), 'USD');
  assert.equal(defaultCurrency('fr-FR'), 'USD');
  assert.equal(defaultCurrency('en-GB'), 'USD');
});

test('Haftungshinweis: EN/DE vollständig, alle freigegebenen Punkte, Download-Seite identisch zum App-Text', () => {
  assert.equal(LEGAL.EN.points.length, LEGAL.DE.points.length);
  const all = (l: 'EN' | 'DE') => (LEGAL[l].intro + LEGAL[l].points.map((p) => p.title + ' ' + p.body).join(' ')).toLowerCase();
  const en = all('EN'), de = all('DE');
  for (const w of ['as is', 'warranty', 'own risk', 'seed', 'non-custodial', 'never has access', 'changenow', 'exolix', 'not a lock on the blockchain', 'beta', 'aml', 'open-source']) assert.ok(en.includes(w), 'EN: ' + w);
  for (const w of ['wie besehen', 'gewährleistung', 'eigenes risiko', 'seed', 'non-custodial', 'nie zugriff', 'changenow', 'exolix', 'keine sperre auf der blockchain', 'beta', 'aml', 'open-source']) assert.ok(de.includes(w), 'DE: ' + w);
  assert.equal(DISCLAIMER_VERSION, 1);
  const md = fs.readFileSync(__dirname + '/../DISCLAIMER-download-page.md', 'utf8');
  assert.ok(md.includes(disclaimerMarkdown()));
  assert.match(md, /nicht deployt|NICHT veröffentlicht/i);
  assert.match(md, /keine Rechtsberatung/i);
  assert.equal(SUPPORT_X_URL, 'https://x.com/KallubiBSV');
});

test('Wiederherstellung: alle Pfad-Familien ergeben dieselbe Adresse wie der Standard-Ableiter', () => {
  const d = new HdDeriver(ABANDON, '', 'main');
  const paths: string[] = [];
  for (const f of FAMILIES) for (const c of f.chains) for (const i of [0, 1, 57, 199]) paths.push(`${f.base}/${c}/${i}`);
  for (const p of SINGLE_PATHS) paths.push(p);
  for (const p of paths) assert.equal(d.address(p), deriveAddress(ABANDON, p, ''), p);
});

test('Gate/Anzeige: Haftungs-Hinweis liegt vor der App, Einstellungen verlinken Rechtliches + Support', () => {
  const layout = fs.readFileSync(__dirname + '/../src/app/_layout.tsx', 'utf8');
  assert.match(layout, /<DisclaimerGate>[\s\S]*<ThemedStack/);
  const more = fs.readFileSync(__dirname + '/../src/app/(tabs)/more.tsx', 'utf8');
  assert.match(more, /href: '\/legal'/);
  assert.match(more, /href: '\/support'/);
});

test('Exodus-BSV: m/44\'/236\'/0\'/0/0 ist Teil des automatischen Scans (Gap 200, Kette 0+1) – bekannter Vektor', () => {
  // Vektor: offizieller BIP39-Testvektor auf dem Exodus-BSV-Pfad (separat nachgerechnet in tests/bip44-path-vector.test.ts)
  const M = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const d = new HdDeriver(M, '', 'main');
  assert.equal(d.address("m/44'/236'/0'/0/0"), '1K6LZdwpKT5XkEZo2T2kW197aMXYbYMc4f');
  const f = FAMILIES.find((x) => x.base === "m/44'/236'/0'");
  assert.ok(f, 'Familie m/44\'/236\'/0\' fehlt');
  assert.equal(f!.gap, 200);
  assert.deepEqual(f!.chains, [0, 1, 2]); // r22: + Kette 2 (RelayX-Ordinals, Gap 20) wie Desktop
  // Exodus-Portfolios 2/3 (Konto 1/2) und die historischen Varianten 145\'/0\' sind ebenfalls dabei
  for (const b of ["m/44'/236'/1'", "m/44'/236'/2'", "m/44'/145'/0'", "m/44'/0'/0'"]) assert.ok(FAMILIES.some((x) => x.base === b), b);
});

test('Erscheinungsbild: Standard dunkel, Umschalter hell/dunkel/System bleibt, gespeicherte Wahl wird nicht überschrieben', () => {
  const settings = fs.readFileSync(__dirname + '/../src/services/settings.ts', 'utf8');
  const provider = fs.readFileSync(__dirname + '/../src/theme/ThemeProvider.tsx', 'utf8');
  const ui = fs.readFileSync(__dirname + '/../src/components/SettingsR4.tsx', 'utf8');
  assert.match(settings, /v === 'dark' \|\| v === 'light' \|\| v === 'system'/);
  assert.match(settings, /return 'dark'/);
  assert.match(provider, /useState<ThemePref>\('dark'\)/);
  assert.doesNotMatch(provider, /useState<ThemePref>\('system'\)/);
  assert.match(provider, /getThemePref\(\)\.then\(setPrefState\)/);
  assert.match(ui, /\(\['system', 'dark', 'light'\] as const\)/);
});
