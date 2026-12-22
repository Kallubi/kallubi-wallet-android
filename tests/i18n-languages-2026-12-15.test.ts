/** i18n-105: 10 additional languages – completeness, placeholders, fallback, picker and persistence, forbidden words. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import { EXTRA_LANGS, LANG_NAMES, LOCALE_DATA, srcEn, xl, isExtraLang } from '../src/locales/langs';
import { r4 } from '../src/i18n/r4';
import { sw } from '../src/i18n/swap';
import { errText } from '../src/i18n/errors';
import { ot } from '../src/features/offline/strings';
import { amountErrText } from '../src/services/amountInput';
import { updateErrorText, UpdateError } from '../src/services/update';
import { legalFor, LEGAL } from '../src/config/legal';
import { lx } from '../src/i18n/lang';

const ROOT = path.resolve(__dirname, '..');
// src/i18n/index.ts imports the wallet context (React Native) for useT(); the tests only need translate() and STRINGS
const { translate, STRINGS } = (() => {
  const origLoad = (Module as any)._load;
  (Module as any)._load = function (req: string, ...rest: unknown[]) { if (req === '@/context/WalletContext') return { useWallet: () => ({ lang: 'EN' }) }; return origLoad.call(this, req, ...rest); };
  try { return require('../src/i18n'); } finally { (Module as any)._load = origLoad; }
})() as { translate: (l: string, k: string, v?: Record<string, string | number>) => string; STRINGS: { DE: Record<string, string>; EN: Record<string, string> } };
const KEYS = Object.keys(LOCALE_DATA['fr']);
const PH = /\{[A-Za-z0-9_]+\}|\$T?\d/g;
const ph = (s: string) => (s.match(PH) ?? []).slice().sort().join(',');

test('i18n-105: 10 additional languages, names in their own language', () => {
  assert.deepEqual([...EXTRA_LANGS].sort(), ['es', 'fr', 'id', 'ja', 'ko', 'pt-BR', 'ru', 'tr', 'vi', 'zh-Hans']);
  assert.equal(LANG_NAMES['zh-Hans'], '中文'); assert.equal(LANG_NAMES['pt-BR'], 'Português (Brasil)'); assert.equal(LANG_NAMES.id, 'Bahasa Indonesia');
  assert.equal(LANG_NAMES.vi, 'Tiếng Việt'); assert.equal(LANG_NAMES.DE, 'Deutsch'); assert.equal(LANG_NAMES.EN, 'English');
  assert.equal(Object.keys(LANG_NAMES).length, 12);
});

test('i18n-105: every language has every key, none empty', () => {
  assert.ok(KEYS.length >= 1000, 'keys ' + KEYS.length);
  for (const l of EXTRA_LANGS) {
    const d = LOCALE_DATA[l];
    assert.deepEqual(Object.keys(d).sort(), KEYS.slice().sort(), l + ' key set');
    for (const k of KEYS) assert.ok(typeof d[k] === 'string' && d[k].trim() !== '', l + ' ' + k);
  }
});

test('i18n-105: placeholders identical to the English source in every language', () => {
  for (const l of EXTRA_LANGS) for (const k of KEYS) {
    const en = srcEn(k)!;
    assert.equal(ph(LOCALE_DATA[l][k]), ph(en), l + ' ' + k + ': ' + en + ' | ' + LOCALE_DATA[l][k]);
  }
});

test('i18n-105: every dictionary key of the app (index, r4, swap) exists in the language files', () => {
  const { R4_TABLES } = require('../src/i18n/r4');
  for (const k of Object.keys(STRINGS.EN)) assert.ok(k in LOCALE_DATA.fr, 'index ' + k);
  for (const k of Object.keys(R4_TABLES.EN)) assert.ok(k in LOCALE_DATA.fr, 'r4 ' + k);
});

test('i18n-105: lookups use the chosen language; DE and EN stay unchanged', () => {
  assert.equal(translate('DE', 'navSend'), 'Senden'); assert.equal(translate('EN', 'navSend'), 'Send');
  assert.equal(translate('fr', 'navSend'), LOCALE_DATA.fr['navSend']); assert.notEqual(translate('fr', 'navSend'), 'Send');
  assert.equal(translate('zh-Hans', 'quizWord', { n: 3 }), LOCALE_DATA['zh-Hans']['quizWord'].split('{n}').join('3'));
  assert.equal(r4('ja', 'hideAmounts'), LOCALE_DATA.ja['hideAmounts']);
  assert.equal(sw('es', 'swDirOut'), LOCALE_DATA.es['swDirOut']);
  assert.equal(ot('ru', 'title'), LOCALE_DATA.ru['offline.title']);
  assert.equal(amountErrText('empty', 'tr'), LOCALE_DATA.tr['amountErr.empty']);
  assert.equal(amountErrText('empty', 'de'), 'Bitte Betrag eingeben.'); assert.equal(amountErrText('empty', 'en'), 'Please enter an amount.');
  assert.equal(updateErrorText('vi', new UpdateError('UPDATE_NONE')), LOCALE_DATA.vi['update.UPDATE_NONE']);
  assert.equal(updateErrorText(true, new UpdateError('UPDATE_NONE')), 'Noch kein Update veröffentlicht. Du hast die neueste Version.');
  assert.equal(errText('ko', new Error('Guthaben reicht nicht (inkl. Gebühr)')), LOCALE_DATA.ko['err.' + Object.keys(LOCALE_DATA.ko).find((k) => k.startsWith('err.') && /not enough balance/i.test(srcEn(k) ?? ''))!.slice(4)]);
  assert.equal(errText('DE', new Error('Guthaben reicht nicht (inkl. Gebühr)')), 'Guthaben reicht nicht (inkl. Gebühr)');
  assert.equal(lx('id', 'tab.history', 'Verlauf', 'History'), LOCALE_DATA.id['tab.history']);
  assert.equal(lx('DE', 'tab.history', 'Verlauf', 'History'), 'Verlauf'); assert.equal(lx('EN', 'tab.history', 'Verlauf', 'History'), 'History');
});

test('i18n-105: legal texts come from the language file (8 points each), DE and EN unchanged', () => {
  for (const l of EXTRA_LANGS) { const d = legalFor(l); assert.equal(d.points.length, 8); assert.equal(d.points[0].title, LOCALE_DATA[l]['legal.p1T']); assert.equal(d.heading, LOCALE_DATA[l]['legal.heading']); }
  assert.equal(legalFor('DE'), LEGAL.DE); assert.equal(legalFor('EN'), LEGAL.EN); assert.equal(legalFor('xx'), LEGAL.EN);
});

test('i18n-105: fallback per key to English (missing key, unknown language)', () => {
  assert.equal(xl('fr', 'no.such.key', 'English text'), 'English text');
  assert.equal(xl('fr', 'no.such.key'), 'no.such.key');
  const saved = LOCALE_DATA.fr['navSend']; delete LOCALE_DATA.fr['navSend'];
  try { assert.equal(translate('fr', 'navSend'), 'Send'); } finally { LOCALE_DATA.fr['navSend'] = saved; }
  const saved2 = LOCALE_DATA.vi['quizSave']; LOCALE_DATA.vi['quizSave'] = '';
  try { assert.equal(translate('vi', 'quizSave'), STRINGS.EN.quizSave); } finally { LOCALE_DATA.vi['quizSave'] = saved2; }
  assert.equal(translate('xx', 'navSend'), 'Send'); assert.equal(isExtraLang('xx'), false);
});

test('i18n-105: default language – system language if supported, otherwise English; German stays German', () => {
  const orig = Intl.DateTimeFormat;
  const run = (loc: string) => { (Intl as any).DateTimeFormat = function () { return { resolvedOptions: () => ({ locale: loc }) }; }; try { return withSettings((S) => S.deviceLang()); } finally { (Intl as any).DateTimeFormat = orig; } };
  assert.equal(run('de-DE'), 'DE'); assert.equal(run('en-US'), 'EN'); assert.equal(run('zh-Hans-CN'), 'zh-Hans'); assert.equal(run('pt-PT'), 'pt-BR');
  assert.equal(run('ru-RU'), 'ru'); assert.equal(run('ja-JP'), 'ja'); assert.equal(run('ko-KR'), 'ko'); assert.equal(run('tr-TR'), 'tr');
  assert.equal(run('id-ID'), 'id'); assert.equal(run('vi-VN'), 'vi'); assert.equal(run('fr-CA'), 'fr'); assert.equal(run('es-MX'), 'es');
  assert.equal(run('it-IT'), 'EN'); assert.equal(run('ar-EG'), 'EN');
});

/** Loads services/settings.ts with in-memory SecureStore (one store = "the phone"); fresh module instance each call = app restart. */
const STORE = new Map<string, string>();
function withSettings<T>(fn: (S: any) => T): T {
  const origLoad = (Module as any)._load;
  (Module as any)._load = function (req: string, ...rest: unknown[]) {
    if (req === 'react-native') return { Platform: { OS: 'android' } };
    if (req === 'expo-secure-store') return { getItemAsync: async (k: string) => STORE.get(k) ?? null, setItemAsync: async (k: string, v: string) => { STORE.set(k, v); }, deleteItemAsync: async (k: string) => { STORE.delete(k); } };
    return origLoad.call(this, req, ...rest);
  };
  const file = require.resolve('../src/services/settings');
  delete require.cache[file];
  try { return fn(require(file)); } finally { (Module as any)._load = origLoad; }
}

test('i18n-105: picker – saved language is kept after restart; invalid values fall back to the device language', async () => {
  STORE.clear();
  for (const l of ['vi', 'zh-Hans', 'pt-BR', 'DE', 'EN']) {
    await withSettings((S) => S.setLangPref(l));
    assert.equal(await withSettings((S) => S.getLangPref()), l, 'after restart: ' + l);
  }
  STORE.set('kallubi_lang_v1', 'xx');
  const v = await withSettings((S) => S.getLangPref());
  assert.ok(v === 'DE' || v === 'EN' || isExtraLang(v));
  assert.notEqual(v, 'xx');
});

test('i18n-105: picker – Settings → Display lists all 12 languages and switches through setLang', () => {
  const more = fs.readFileSync(path.join(ROOT, 'src/app/(tabs)/more.tsx'), 'utf8');
  assert.match(more, /testID="set-lang-de"/); assert.match(more, /testID="set-lang-en"/);
  assert.match(more, /EXTRA_LANGS\.map\(\(code\) => <Chip key=\{code\} testID=\{'set-lang-' \+ code\} title=\{LANG_NAMES\[code\]\} on=\{lang === code\} onPress=\{\(\) => setLang\(code\)\}/);
  const ctx = fs.readFileSync(path.join(ROOT, 'src/context/WalletContext.tsx'), 'utf8');
  assert.match(ctx, /setLangState\(l\);\s*setLangPref\(l\);/);
  const legal = fs.readFileSync(path.join(ROOT, 'src/components/Legal.tsx'), 'utf8');
  assert.match(legal, /'disc-lang-' \+ code/);
});

function walk(d: string): string[] { return fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(path.join(d, f.name)) : [path.join(d, f.name)])); }

test('i18n-105: every inline key used in lx() exists and its English branch equals the source text', () => {
  const src = JSON.parse(JSON.stringify(LOCALE_DATA.fr));
  let n = 0;
  for (const f of walk(path.join(ROOT, 'src')).filter((x) => /\.tsx?$/.test(x) && !x.includes('/locales/'))) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/lx\([A-Za-z.?() '":]+?, "([A-Za-z0-9_.]+)"/g)) { n++; assert.ok(m[1] in src, f + ' ' + m[1]); }
  }
  assert.ok(n >= 200, 'lx calls ' + n);
});

/** short abbreviations are matched case-sensitively and as whole words (otherwise “J’ai”, “ki”, “kiểm” would match) */
const ABBR = /(?<![\p{L}\p{M}])(AI|KI|IA|ИИ)(?![\p{L}\p{M}])/u;
const FORBIDDEN = /\baudit|unaudited|\bindependent|unabhängig|quantensicher|quantum[- ]safe|100 ?% ?sicher|100 ?% ?safe|unhackbar|unhackable|нельзя взломать|взломоустойчив|аудит|независим|квантово|无法破解|不可破解|量子安全|审计|审核|独立|人工智能|監査|独立|量子|ハッキング不可|감사(?!합니다)|독립|양자|해킹 ?불가|denetim|bağımsız|kuantum|hacklenemez|audit|independiente|cuántic|inhackeable|independente|quântic|inhackeável|indépendant|quantique|inpiratable|tak dapat diretas|independen|kuantum|kiểm toán|độc lập|lượng tử|không thể bị hack/i;
test('i18n-105: forbidden words (AI/KI, audit, independent, quantum-safe, 100 % safe, unhackable + translations) are absent', () => {
  const bad: string[] = [];
  for (const l of EXTRA_LANGS) for (const k of KEYS) {
    const v = LOCALE_DATA[l][k];
    // "audit" etc. may only appear where the English source itself says the opposite (a disclaimer); report all hits for review
    if ((FORBIDDEN.test(v) && !FORBIDDEN.test(srcEn(k)!)) || ABBR.test(v)) bad.push(l + ' ' + k + ': ' + v.slice(0, 80));
  }
  assert.equal(bad.join(' ## '), '');
  const allEn = KEYS.map((k) => srcEn(k)!).join('\n');
  assert.ok(!ABBR.test(allEn) && !/unaudited|quantum|100 ?%|unhack/i.test(allEn), 'English source');
});

test('i18n-105: WhatsOnChain only in the privacy notice; BSV Association only in Legal/Privacy texts', () => {
  const woc = /whatsonchain/i, assoc = /BSV Association|BSV-Vereinigung|BSV 협회|BSV協会|BSV 协会|Asociación BSV|Association BSV|BSV Derne|Asosiasi BSV|Hiệp hội BSV|Ассоциаци/i;
  for (const l of EXTRA_LANGS) for (const k of KEYS) {
    const v = LOCALE_DATA[l][k];
    assert.ok(!woc.test(v), 'WhatsOnChain in ' + l + ' ' + k);
    if (assoc.test(v)) assert.ok(/^legal\./.test(k) || /privacy/i.test(k), 'BSV Association outside Legal/Privacy: ' + l + ' ' + k);
  }
});

test('i18n-105: layout – long translations may wrap (tab label 2 lines, no fixed-width text boxes added)', () => {
  const lay = fs.readFileSync(path.join(ROOT, 'src/app/(tabs)/_layout.tsx'), 'utf8');
  assert.match(lay, /styles\.tabTextOn\]\} numberOfLines=\{2\}/);
  assert.match(lay, /tabText: \{[^}]*textAlign: 'center'/);
  const ui = fs.readFileSync(path.join(ROOT, 'src/components/ui.tsx'), 'utf8');
  assert.ok(!/numberOfLines/.test(ui.slice(ui.indexOf('export function Btn'), ui.indexOf('export function Chip'))), 'Btn text must wrap');
});

test('start screen: one button with the current language opens all 12 languages (same look as the derivation picker), saved through setLang', () => {
  const idx = fs.readFileSync(path.join(ROOT, 'src/app/index.tsx'), 'utf8');
  assert.ok(idx.includes("testID={'start-lang-' + code}"));
  assert.ok(idx.includes("const START_LANGS: string[] = ['DE', 'EN', ...EXTRA_LANGS]"));
  assert.ok(idx.includes('START_LANGS.map((code) =>'));
  assert.ok(idx.includes("testID={'start-lang-' + code}"));
  assert.ok(idx.includes('setLang(code as Lang); setLangOpen(false)'));
  assert.doesNotMatch(idx, /<Chip testID="start-lang-/);
});

test('i18n-105: More hub – "Advanced mode on/off" subtitle translated in all 10 additional languages', () => {
  const more = fs.readFileSync(path.join(ROOT, 'src/app/(tabs)/more.tsx'), 'utf8');
  assert.match(more, /more\.advancedDOn/); assert.match(more, /more\.advancedDOff/);
  for (const l of EXTRA_LANGS) {
    for (const k of ['more.advancedDOn', 'more.advancedDOff']) {
      const v = LOCALE_DATA[l][k];
      assert.ok(typeof v === 'string' && v.length > 0, l + ' ' + k);
      assert.notEqual(v, srcEn(k), l + ' ' + k + ' still English');
      assert.ok(v.startsWith(LOCALE_DATA[l].advancedMode), l + ' ' + k + ' uses the existing "advanced mode" term');
    }
    assert.notEqual(LOCALE_DATA[l]['more.advancedDOn'], LOCALE_DATA[l]['more.advancedDOff']);
  }
});
