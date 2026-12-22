/**
 * i18n-105: number and date formats per selected app language (Intl).
 * DE and EN stay exactly as before. Digits are always 0-9 (numberingSystem 'latn').
 * Only for display – copied amounts (clipboard, QR, CSV) stay machine-readable with a dot.
 */
const NUM_LOCALE: Record<string, string> = { DE: 'de-DE', EN: 'en-US', 'zh-Hans': 'zh-CN', es: 'es-ES', 'pt-BR': 'pt-BR', ru: 'ru-RU', fr: 'fr-FR', ja: 'ja-JP', ko: 'ko-KR', tr: 'tr-TR', id: 'id-ID', vi: 'vi-VN' };
const DATE_LOCALE: Record<string, string> = { ...NUM_LOCALE, EN: 'en-GB' };

function key(lang: unknown): string {
  const l = String(lang ?? '');
  if (/^de$/i.test(l)) return 'DE';
  if (/^en$/i.test(l)) return 'EN';
  return l;
}
export function numLocale(lang: unknown): string { return NUM_LOCALE[key(lang)] ?? 'en-US'; }
export function dateLocale(lang: unknown): string { return DATE_LOCALE[key(lang)] ?? 'en-GB'; }
/** true if the language writes decimals with a comma */
export function commaDecimal(lang: unknown): boolean {
  const k = key(lang);
  if (k === 'DE') return true;
  if (k === 'EN' || !NUM_LOCALE[k]) return false;
  try {
    const p = new Intl.NumberFormat(NUM_LOCALE[k] as string, { numberingSystem: 'latn' }).formatToParts(1.5);
    return p.some((x) => x.type === 'decimal' && x.value === ',');
  } catch { return false; }
}
/** integer digits with the language's thousands grouping */
export function groupInt(digits: string, lang: unknown): string {
  const k = key(lang);
  if (k === 'DE' || k === 'EN' || !NUM_LOCALE[k]) return digits.replace(/\B(?=(\d{3})+(?!\d))/g, k === 'DE' ? '.' : ',');
  try { return BigInt(digits).toLocaleString(NUM_LOCALE[k] as string, { numberingSystem: 'latn' }); } catch { return digits.replace(/\B(?=(\d{3})+(?!\d))/g, commaDecimal(k) ? '.' : ','); }
}
export function decSep(lang: unknown): string { return commaDecimal(lang) ? ',' : '.'; }
