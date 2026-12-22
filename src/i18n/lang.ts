/**
 * i18n-105: app language. 'DE' and 'EN' behave exactly as before; the 10 additional languages
 * look up their texts by key in locales/langs.ts and fall back to English per key.
 */
import { isExtraLang, isLang, xl } from '@/locales/langs';

export type Lang = 'DE' | 'EN' | 'zh-Hans' | 'es' | 'pt-BR' | 'ru' | 'fr' | 'ja' | 'ko' | 'tr' | 'id' | 'vi';
export { isExtraLang, isLang };

/** Text for an additional language (null for DE/EN, so callers keep their old DE/EN choice). */
export function x(lang: string, key: string, en?: string): string | null {
  return isExtraLang(lang) ? xl(lang, key, en) : null;
}

/** Inline DE/EN text: de ? deText : enText becomes lx(lang, key, deText, enText). */
export function lx(lang: string, key: string, deText: string, enText: string): string {
  const v = x(lang, key);
  return v ?? (lang === 'DE' ? deText : enText);
}

/** Language for system dialogs / pickers that only know German or English. */
export const isGerman = (lang: string) => lang === 'DE';
