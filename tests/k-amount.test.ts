/**
 * Prüfung 2026-11, Entscheidungen K-9 (freie Betragseingabe ab 55 sats, klarer Hinweis darunter) und K-12 (Android
 * bekommt die Eingabe in USD und EUR wie Desktop: gleiche Regeln, ganze sats, Kurs der gewählten Währung, Kurs-Alter).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AMOUNT_ERR_TEXT, AMOUNT_UNITS, DEFAULT_SEND_UNIT, MAX_FIAT_RATE_AGE_MS, MIN_SEND_SATS, SEND_UNIT_KEY, amountErrText, amountInputText, cleanAmountInput, fiatRateFor,
  isAmountUnit, parseAmount, parseSavedSendUnit, parseSendAmount, type AmountUnit,
} from '../src/services/amountInput';
import { DUST_LIMIT_SATS } from '../src/config/wallet';
import { parsePrices, parseWocUsd, PRICE_URL } from '../src/services/fiat';
import { desktopFile } from './_desktop';

const NOW = 1_800_000_000_000;
const DESK_FILE = desktopFile('ui-helpers.js');
const DESK = DESK_FILE ? path.dirname(DESK_FILE) : null;
const read = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('K-9: Untergrenze = Staubgrenze der Wallet (55 sats)', () => {
  assert.equal(MIN_SEND_SATS, DUST_LIMIT_SATS);
  assert.equal(MIN_SEND_SATS, 55);
});

test('K-9: jeder Betrag ab 55 sats geht (sats und BSV), darunter klarer Hinweis', () => {
  for (const n of [55, 56, 100, 300, 500, 545, 546, 1000, 123456789]) assert.deepEqual(parseSendAmount(String(n), 'sats'), { ok: true, sats: n }, String(n));
  assert.deepEqual(parseSendAmount('0,000003', 'bsv'), { ok: true, sats: 300 });
  assert.deepEqual(parseSendAmount('0.00000055', 'bsv'), { ok: true, sats: 55 });
  assert.equal(parseSendAmount('54', 'sats').ok, false);
  assert.equal((parseSendAmount('54', 'sats') as { err: string }).err, 'dust');
  assert.equal((parseSendAmount('0.00000054', 'bsv') as { err: string }).err, 'dust');
  assert.match(amountErrText('dust', 'DE'), /Mindestens 55 sats/);
  assert.match(amountErrText('dust', 'EN'), /At least 55 sats/);
  for (const [k, v] of Object.entries(AMOUNT_ERR_TEXT)) assert.ok(v[0] && v[1], k);
});

test('K-12: USD und EUR – ganze sats, Kurs der gewählten Währung, höchstens 2 Nachkommastellen', () => {
  assert.deepEqual(parseSendAmount('25', 'eur', 40, NOW, NOW), { ok: true, sats: 62_500_000 });
  assert.deepEqual(parseSendAmount('0,01', 'usd', 41.37, NOW, NOW), { ok: true, sats: 24_172 });
  assert.equal((parseSendAmount('1,234', 'eur', 40, NOW, NOW) as { err: string }).err, 'ambiguous');
  assert.equal((parseSendAmount('0,01', 'usd', 1e6, NOW, NOW) as { err: string }).err, 'dust');
  for (const p of [null, undefined, 0, -1, NaN, Infinity, 2e7]) assert.equal((parseSendAmount('5', 'eur', p as number, NOW, NOW) as { err: string }).err, 'price', String(p));
  assert.equal((parseSendAmount('5', 'usd', 40, NOW - MAX_FIAT_RATE_AGE_MS - 1, NOW) as { err: string }).err, 'priceOld');
  assert.equal((parseSendAmount('5', 'usd', 40, 0, NOW) as { err: string }).err, 'priceOld');
  assert.equal((parseSendAmount('5', 'usd', 40, NOW + 120_000, NOW) as { err: string }).err, 'priceOld');
  assert.equal(parseSendAmount('5', 'usd', 40, NOW - MAX_FIAT_RATE_AGE_MS, NOW).ok, true);
  assert.equal(amountInputText(100_000_000, 'eur', 37.21, 'DE'), '37,21');
  assert.equal(amountInputText(100_000_000, 'usd', 37.21, 'EN'), '37.21');
  assert.equal(cleanAmountInput(' 1.234,5 € '), '1.234,5');
});

test('K-12: Kurs nur im Mainnet, nur die gewählte Währung (EUR nie aus USD geschätzt)', () => {
  // RC2 (M2): Eingabe in Fiat nur mit bestätigtem Kurs (checked)
  const cg = { EUR: 30, USD: 35, at: NOW, source: 'coingecko' as const, checked: true };
  const woc = { EUR: null, USD: 35, at: NOW, source: 'woc' as const, checked: true };
  assert.equal(fiatRateFor('usd', { ...cg, checked: false }, true), null);
  assert.equal(fiatRateFor('usd', { EUR: 30, USD: 35, at: NOW, source: 'coingecko' }, true), null);
  assert.equal(fiatRateFor('eur', cg, true), 30);
  assert.equal(fiatRateFor('usd', cg, true), 35);
  assert.equal(fiatRateFor('eur', woc, true), null);
  assert.equal(fiatRateFor('usd', woc, true), 35);
  assert.equal(fiatRateFor('usd', cg, false), null);
  assert.equal(fiatRateFor('sats', cg, true), null);
  assert.equal(fiatRateFor('usd', null, true), null);
});

test('K-12: Kursquelle wie Desktop – CoinGecko (EUR+USD) zuerst, Rückfall nur USD, unstimmige Paare verworfen', () => {
  assert.match(PRICE_URL, /vs_currencies=eur,usd/);
  assert.ok(parsePrices({ 'bitcoin-cash-sv': { eur: 30, usd: 35 } }));
  assert.equal(parsePrices({ 'bitcoin-cash-sv': { eur: 30, usd: 300 } }), null);
  assert.equal(parseWocUsd({ rate: 35 })?.EUR, null);
});

test('K-12: Parität – Android und Desktop liefern für jede Eingabe dasselbe Ergebnis', () => {
  if (!DESK) return; // nur im gemeinsamen Arbeitsbaum prüfbar
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const KH = require(path.join(DESK, 'ui-helpers.js'));
  assert.equal(KH.MIN_SEND_SATS, MIN_SEND_SATS);
  assert.equal(KH.MAX_FIAT_RATE_AGE_MS, MAX_FIAT_RATE_AGE_MS);
  const inputs = ['', ' ', '0', '1', '54', '55', '300', '546', '0,5', '0.5', '1,23', '1.234', '1,2345', '0,00000054', '0,00000055', '0.000003', '12345678', '123456789',
    '21000000', '99999999999999999', '1e3', '0x10', '-5', '1.2.3', 'abc', '5 €', '.5', '5.', '19,99', '0,01', '1234,56', '999999999999', '9999999999999'];
  const prices = [null, 0, 41.37, 37.21, 0.001, 1e6, 2e7];
  const ages = [NOW, NOW - MAX_FIAT_RATE_AGE_MS - 1, 0];
  let n = 0;
  for (const s of inputs) for (const u of AMOUNT_UNITS as readonly AmountUnit[]) for (const p of prices) for (const at of ages) {
    assert.deepEqual(parseSendAmount(s, u, p, at, NOW), KH.parseSendAmount(s, u, p, at, NOW), `${JSON.stringify(s)} ${u} ${p} ${at}`);
    assert.deepEqual(parseAmount(s, u, p), KH.parseAmount(s, u, p), `${JSON.stringify(s)} ${u} ${p}`);
    n++;
  }
  for (const sats of [1, 55, 300, 24_172, 62_500_000, 100_000_000, 2_100_000_000_000_000]) for (const u of AMOUNT_UNITS as readonly AmountUnit[]) for (const p of [null, 41.37]) {
    assert.equal(amountInputText(sats, u, p, 'DE'), KH.amountInputText(sats, u, p, 'de'));
    assert.equal(amountInputText(sats, u, p, 'EN'), KH.amountInputText(sats, u, p, 'en'));
  }
  assert.ok(n > 2000);
  // gleiche Hinweistexte wie Desktop (ui-r5.js amtErr_*)
  const r5 = fs.readFileSync(path.join(DESK, 'ui-r5.js'), 'utf8');
  for (const [k, v] of Object.entries(AMOUNT_ERR_TEXT)) {
    assert.ok(r5.includes(`amtErr_${k}: '${v[0]}'`), 'DE ' + k);
    assert.ok(r5.includes(`amtErr_${k}: '${v[1]}'`), 'EN ' + k);
  }
});

test('K-9/K-12: Senden-Bildschirm – Einheiten sats/BSV/USD/EUR, strenge Eingabe, Hinweis, Max/Zahlungsanfrage exakt in BSV', () => {
  const s = read('src/app/(tabs)/send.tsx');
  assert.match(s, /const UNIT_LABEL: Record<AmountUnit, string> = \{ sats: 'sats', bsv: 'BSV', usd: '≈ USD', eur: '≈ EUR' \}/);
  assert.match(s, /AMOUNT_UNITS\.map\(\(u\) => <Chip key=\{u\} testID=\{`send-unit-\$\{u\}`\}/);
  assert.match(s, /const sendAmountOf = \(text: string, u: AmountUnit\) => parseSendAmount\(text, u, rateFor\(u\), prices\?\.at \?\? 0\)/);
  assert.match(s, /const rateFor = \(u: AmountUnit\) => fiatRateFor\(u, prices, isMain\)/);
  assert.match(s, /testID="send-amount-hint"/);
  assert.match(s, /if \(!amtRes\.ok\) \{ setErr\(amountErrText\(amtRes\.err, lang\)\); return; \}/);
  assert.match(s, /const u: AmountUnit = isFiatUnit\(unit\) \? 'bsv' : unit;/);
  assert.match(s, /setAmountSats\(pr\.amountSats\)/);
  assert.match(s, /setAmountSats\(max > 0 \? max : 0\)/);
  assert.doesNotMatch(s, /sanitizeBsvAmount/); // kein stilles Abschneiden mehr – Hinweis statt Rundung
  const c = read('src/context/WalletContext.tsx');
  assert.match(c, /const refreshPrices = useCallback\(\(maxAgeMs = 55_000\)/);
});

test('K-12 Parität: Zusatz-Empfänger – USD/EUR ohne Kurs zeigt dieselbe Meldung „kein Kurs“ wie Desktop', () => {
  const s = read('src/app/(tabs)/send.tsx');
  assert.match(s, /if \(isFiatUnit\(u\) && !\(rateFor\(u\)! > 0\)\) return \{ \.\.\.r, hint: amountErrText\('price', lang\) \};/);
  assert.match(s, /\{row\.hint \? <Text style=\{ui\.err\} testID=\{`send-extra-\$\{i\}-hint`\}>\{row\.hint\}<\/Text>/);
  assert.match(s, /amount: limitAmountInput\(v, maxDecimals\(r\.unit\), r\.amount\), hint: null/); // Tippen löscht den Hinweis (R3: mit Nachkommastellen-Grenze)
  if (DESK) {
    const r5 = fs.readFileSync(path.join(DESK, 'ui-r5.js'), 'utf8');
    assert.ok(r5.includes(`amtErr_price: '${AMOUNT_ERR_TEXT.price[0]}'`) && r5.includes(`amtErr_price: '${AMOUNT_ERR_TEXT.price[1]}'`));
  }
});

test('K-12: Kurs-Abfrage nie in einem setState-Updater (keine Doppel-Abfrage), höchstens eine gleichzeitig', () => {
  const c = read('src/context/WalletContext.tsx');
  assert.doesNotMatch(c, /setPrices\(\(old\)/);
  assert.equal((c.match(/fetchPrices\(\)/g) || []).length, 1);
  assert.match(c, /if \(priceFetch\.current\) return;/);
  assert.match(c, /\.finally\(\(\) => \{ priceFetch\.current = null; \}\)/);
  assert.match(c, /refreshPrices\(55_000\);/);
});

test('Standard-Sendeeinheit ist BSV; eine gespeicherte gültige Wahl bleibt, Ungültiges fällt auf BSV zurück', () => {
  assert.equal(DEFAULT_SEND_UNIT, 'bsv');
  assert.deepEqual(AMOUNT_UNITS, ['sats', 'bsv', 'usd', 'eur']);
  assert.equal(SEND_UNIT_KEY, 'kallubi_send_unit_v1');
  assert.equal(isAmountUnit('bsv'), true);
  assert.equal(isAmountUnit('sats'), true);
  assert.equal(isAmountUnit('usd'), true);
  assert.equal(isAmountUnit('eur'), true);
  assert.equal(isAmountUnit('BTC'), false);
  assert.equal(isAmountUnit(''), false);
  assert.equal(parseSavedSendUnit(undefined), 'bsv');
  assert.equal(parseSavedSendUnit(null), 'bsv');
  assert.equal(parseSavedSendUnit(''), 'bsv');
  assert.equal(parseSavedSendUnit('nope'), 'bsv');
  assert.equal(parseSavedSendUnit('BSV'), 'bsv');
  assert.equal(parseSavedSendUnit('sats'), 'sats');
  assert.equal(parseSavedSendUnit(' usd '), 'usd');
  assert.equal(parseSavedSendUnit('EUR'), 'eur');
  const s = read('src/app/(tabs)/send.tsx');
  assert.match(s, /useState<AmountUnit>\(DEFAULT_SEND_UNIT\)/);
  assert.match(s, /void setSendUnitPref\(to\)/);
  assert.match(s, /unitTouched\.current = true/);
  assert.match(s, /getSendUnitPref\(\)\.then\(\(u\) => \{ if \(live && !unitTouched\.current\) setUnit\(u\); \}/);
  assert.match(s, /unit: DEFAULT_SEND_UNIT \}/);
  const st = read('src/services/settings.ts');
  assert.match(st, /export async function getSendUnitPref\(\): Promise<AmountUnit>/);
  assert.match(st, /export async function setSendUnitPref\(u: AmountUnit\)/);
  assert.match(st, /parseSavedSendUnit\(await readPref\(SEND_UNIT_KEY\)\)/);
  if (DESK) {
    const KH = require(path.join(DESK, 'ui-helpers.js'));
    assert.equal(KH.DEFAULT_SEND_UNIT, DEFAULT_SEND_UNIT);
    assert.equal(KH.SEND_UNIT_KEY, SEND_UNIT_KEY);
    assert.deepEqual(KH.AMOUNT_UNITS, [...AMOUNT_UNITS]);
    for (const raw of [undefined, null, '', 'nope', 'BSV', 'sats', ' usd ', 'EUR']) {
      assert.equal(parseSavedSendUnit(raw), KH.parseSavedSendUnit(raw), String(raw));
    }
  }
});

test('Rechtstexte und Lizenz: Apache-2.0, nicht MIT als Projektlizenz', () => {
  const legal = read('src/config/legal.ts');
  assert.match(legal, /export const SOURCE_LICENSE = 'Apache-2\.0';/);
  assert.doesNotMatch(legal, /SOURCE_LICENSE = 'MIT'/);
  const i18n = read('src/i18n/r4.ts');
  assert.match(i18n, /legalSource: 'Open Source \(Apache-2\.0\) · Beta'/);
  assert.match(i18n, /legalSource: 'Open source \(Apache-2\.0\) · Beta'/);
  assert.doesNotMatch(i18n, /legalSource: 'Open Source \(MIT\)/);
  const L = read('src/components/Legal.tsx');
  assert.match(L, /R\('legalSource'\)\.replace\('Apache-2\.0', SOURCE_LICENSE\)/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.license, 'Apache-2.0');
  assert.match(read('LICENSE'), /Apache License/);
  assert.doesNotMatch(read('LICENSE'), /650 Industries/);
  assert.match(read('NOTICE'), /Apache License, Version 2\.0/);
});
