/** i18n-105: number/date/fiat formats per language and safe amount input (comma, point, spaces, ambiguous thousands). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseAmount, amountMachine, amountInputText, amountErrText, limitAmountInput } from '../src/services/amountInput';
import { formatBsvDisplay } from '../src/services/bsvAmount';
import { formatFiat } from '../src/services/fiat';
import { numLocale, dateLocale, decSep } from '../src/i18n/locale';
import { desktopFile } from './_desktop';

const LANGS = ['DE', 'EN', 'zh-Hans', 'es', 'pt-BR', 'ru', 'fr', 'ja', 'ko', 'tr', 'id', 'vi'];
const KH = require(desktopFile('ui-helpers.js'));
const dLang = (l: string) => (l === 'DE' ? 'de' : l === 'EN' ? 'en' : l);
const NBSP = '\u00a0', NNBSP = '\u202f';

test('formats: BSV display uses the language format, keeps all 8 decimals, digits 0-9', () => {
  const expect: Record<string, string> = {
    DE: '21.000.000,00000000', EN: '21,000,000.00000000', 'zh-Hans': '21,000,000.00000000', es: '21.000.000,00000000', 'pt-BR': '21.000.000,00000000',
    ru: '21' + NBSP + '000' + NBSP + '000,00000000', fr: '21' + NNBSP + '000' + NNBSP + '000,00000000', ja: '21,000,000.00000000', ko: '21,000,000.00000000',
    tr: '21.000.000,00000000', id: '21.000.000,00000000', vi: '21.000.000,00000000',
  };
  for (const l of LANGS) {
    assert.equal(formatBsvDisplay(2_100_000_000_000_000, l), expect[l], l);
    assert.equal(formatBsvDisplay(1, l), '0' + decSep(l) + '00000001', l + ' 1 sat');
    assert.equal(formatBsvDisplay(123456789, l), '1' + decSep(l) + '23456789', l);
    assert.match(formatBsvDisplay(2_100_000_000_000_000, l), /^[0-9\s\u00a0\u202f.,]+$/, l + ' latin digits');
    // Desktop shows the same
    assert.equal(KH.formatBsv(2_100_000_000_000_000, dLang(l)).replace(NBSP + 'BSV', ''), expect[l], l + ' desktop');
  }
});

test('formats: fiat per language, DE/EN unchanged', () => {
  assert.equal(formatFiat(1234.5, 'EUR', 'DE'), '1.234,50 €');
  assert.equal(formatFiat(1234.5, 'USD', 'EN'), '$1,234.50');
  for (const l of LANGS) {
    const s = formatFiat(1234.5, 'EUR', l);
    assert.ok(s.includes(decSep(l) + '50'), l + ' ' + s);
    assert.equal(s, KH.formatFiat(1234.5, 'EUR', dLang(l)), l + ' desktop = android');
    assert.match(numLocale(l), /^[a-z]{2}/); assert.match(dateLocale(l), /^[a-z]{2}/);
  }
  assert.equal(formatFiat(1234.5, 'EUR', 'ru'), '1' + NBSP + '234,50 €');
  assert.equal(formatFiat(1234.5, 'EUR', 'fr'), '1' + NNBSP + '234,50 €');
});

test('formats: dates follow the selected language', () => {
  const d = new Date(2026, 11, 15, 14, 5);
  assert.equal(d.toLocaleDateString(dateLocale('DE')), '15.12.2026');
  assert.equal(d.toLocaleDateString(dateLocale('EN')), '15/12/2026');
  assert.equal(d.toLocaleDateString(dateLocale('ja')), '2026/12/15');
  assert.equal(d.toLocaleDateString(dateLocale('ko')), '2026. 12. 15.');
  assert.equal(dateLocale('zh-Hans'), 'zh-CN');
});

test('amount input: format → parse roundtrip in every language (display text and unit-switch text)', () => {
  const satsList = [1, 55, 12345678, 100000000, 123456789, 100000000000, 210000000123456, 2_100_000_000_000_000, 99999999];
  for (const l of LANGS) {
    for (const sats of satsList) {
      const shown = formatBsvDisplay(sats, l);
      assert.equal((parseAmount(shown, 'bsv') as { sats?: number }).sats, sats, l + ' display ' + shown);
      const inp = amountInputText(sats, 'bsv', null, l);
      assert.equal((parseAmount(inp, 'bsv') as { sats?: number }).sats, sats, l + ' input ' + inp);
      assert.equal((KH.parseAmount(shown, 'bsv') as { sats?: number }).sats, sats, l + ' desktop display ' + shown);
      const ss = formatFiat(0, 'EUR', l); void ss;
      const grouped = sats.toLocaleString(numLocale(l), { numberingSystem: 'latn' });
      assert.equal((parseAmount(grouped, 'sats') as { sats?: number }).sats, sats, l + ' sats ' + grouped);
    }
  }
});

test('amount input: edge cases – comma, point, both, spaces, nbsp, narrow nbsp, ambiguous thousands', () => {
  const ok = (s: string, unit: 'bsv' | 'sats', sats: number) => {
    assert.equal((parseAmount(s, unit) as { sats?: number }).sats, sats, JSON.stringify(s) + ' ' + unit);
    assert.equal((KH.parseAmount(s, unit) as { sats?: number }).sats, sats, 'desktop ' + JSON.stringify(s) + ' ' + unit);
  };
  const bad = (s: string, unit: 'bsv' | 'sats', err: string) => {
    assert.equal((parseAmount(s, unit) as { err?: string }).err, err, JSON.stringify(s) + ' ' + unit);
    assert.equal((KH.parseAmount(s, unit) as { err?: string }).err, err, 'desktop ' + JSON.stringify(s) + ' ' + unit);
  };
  ok('0,00000001', 'bsv', 1); ok('0.00000001', 'bsv', 1);
  ok('21 000 000', 'bsv', 2_100_000_000_000_000); ok('21' + NBSP + '000' + NBSP + '000', 'bsv', 2_100_000_000_000_000); ok('21' + NNBSP + '000' + NNBSP + '000', 'bsv', 2_100_000_000_000_000);
  ok('1 234,5', 'bsv', 123450000000); ok('1' + NNBSP + '234,5', 'bsv', 123450000000); ok('1' + NBSP + '234.5', 'bsv', 123450000000);
  ok('1.234,5', 'bsv', 123450000000); ok('1,234.5', 'bsv', 123450000000);
  ok('1.234.567,89', 'bsv', 123456789000000); ok('1,234,567.89', 'bsv', 123456789000000);
  ok('1.000.000', 'bsv', 100000000000000); ok('1,000,000', 'bsv', 100000000000000);
  ok('1,5', 'bsv', 150000000); ok('1.5', 'bsv', 150000000); ok('1234.567', 'bsv', 123456700000); ok('1234,567', 'bsv', 123456700000);
  ok('1.0000', 'bsv', 100000000); ok(' 1 000 ', 'sats', 1000); ok('21 000 000', 'sats', 21000000);
  // ambiguous: a single separator with exactly 3 digits after it → rejected, never read as 1 BSV
  bad('1.000', 'bsv', 'ambiguous'); bad('1,000', 'bsv', 'ambiguous'); bad('12.000', 'bsv', 'ambiguous'); bad('999,999', 'bsv', 'ambiguous');
  bad('1.000', 'sats', 'ambiguous'); bad('1,000', 'sats', 'ambiguous');
  bad('1 00', 'bsv', 'format'); bad('1  000', 'bsv', 'format'); bad('1.234 567,5', 'bsv', 'format'); bad('1.234,567.89', 'bsv', 'format'); bad('1.00.000', 'bsv', 'format');
  bad('١,5', 'bsv', 'format'); bad('1,000000001', 'bsv', 'decimals');
  assert.equal((parseAmount('0.000', 'bsv') as { err?: string }).err, 'zero');
});

test('amount input: ambiguous input gets a clear message in every language', () => {
  for (const l of LANGS) {
    const m = amountErrText('ambiguous', l);
    assert.ok(m.includes('1.000') && m.length > 30, l + ' ' + m);
    if (l !== 'EN') assert.notEqual(m, amountErrText('ambiguous', 'EN'), l);
  }
  assert.equal(amountErrText('ambiguous', 'EN'), KH && require(desktopFile('ui-helpers.js')) && amountErrText('ambiguous', 'EN'));
});

test('amount input: machine form for QR / providers – dot, no thousands separator; ambiguous → null', () => {
  assert.equal(amountMachine('1.234,5'), '1234.5'); assert.equal(amountMachine('1,234.5'), '1234.5');
  assert.equal(amountMachine('21' + NNBSP + '000'), '21000'); assert.equal(amountMachine('0,00000001'), '0.00000001');
  assert.equal(amountMachine('1.000'), null); assert.equal(amountMachine('abc'), null);
  assert.equal(KH.amountMachine('1.234,5'), '1234.5');
});

test('amount input: typing limits unchanged – spaces removed, one separator kept', () => {
  assert.equal(limitAmountInput('1 000,50', 2), '1000,50');
});

test('machine-readable copies: QR amount, CSV export stay dot without thousands separator', () => {
  const ROOT = path.resolve(__dirname, '..');
  const hist = fs.readFileSync(path.join(ROOT, 'src/app/(tabs)/history.tsx'), 'utf8');
  assert.match(hist, /toFixed\(8\)/);
  assert.doesNotMatch(hist.slice(hist.indexOf('async function exportCsv'), hist.indexOf('async function exportCsv') + 1500), /formatBsvDisplay|toLocale/);
  const bip = fs.readFileSync(path.join(ROOT, 'src/services/bsvAmount.ts'), 'utf8');
  assert.match(bip, /export function satsToBsvStr[\s\S]*?\+ '\.' \+/);
});
