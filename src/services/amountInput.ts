import { decSep as localeDecSep } from '../i18n/locale';
import { x } from '@/i18n/lang';
/**
 * Prüfung 2026-11 (K-9, K-12): Betragseingabe beim Senden in sats, BSV, USD oder EUR – 1:1 dieselben Regeln wie die
 * Desktop-Wallet (ui-helpers.js parseAmount / parseSendAmount / amountInputText). tests/k-amount.test.ts vergleicht beide
 * Implementierungen Eingabe für Eingabe.
 *
 * - sats: nur ganze Zahl; BSV: höchstens 8 Nachkommastellen; USD/EUR: höchstens 2 Nachkommastellen.
 * - Komma oder Punkt als Dezimaltrenner; Tausenderpunkte werden NICHT erraten → Fehler.
 * - Fiat → sats: Cent als ganze Zahl, sats = kaufmännisch gerundet(Cent × 1 000 000 / Kurs) – immer ganze sats.
 * - Umgerechnet wird nur mit dem Kurs DER gewählten Währung (EUR nie aus USD geschätzt), nur im Mainnet, nur mit einem
 *   Kurs, der höchstens 15 Minuten alt ist.
 * - Senden: Untergrenze 55 sats (BSV-Staubgrenze = DUST_LIMIT_SATS) mit klarem Hinweis.
 * Die System-Bestätigung zeigt danach immer BSV und sats; gesendet wird der dort gezeigte sats-Betrag.
 */
import { DUST_LIMIT_SATS } from '../config/wallet';
import type { Prices } from './fiat';

export type AmountUnit = 'sats' | 'bsv' | 'usd' | 'eur';
export const AMOUNT_UNITS: readonly AmountUnit[] = ['sats', 'bsv', 'usd', 'eur'];
/** Standard beim Senden (Desktop und Android gleich). Eine gespeicherte Nutzerwahl bleibt. */
export const DEFAULT_SEND_UNIT: AmountUnit = 'bsv';
export const SEND_UNIT_KEY = 'kallubi_send_unit_v1';
export function isAmountUnit(u: unknown): u is AmountUnit {
  return (AMOUNT_UNITS as readonly string[]).includes(String(u));
}
/** Rohwert aus dem Speicher: nur sats/bsv/usd/eur, sonst der Standard BSV. */
export function parseSavedSendUnit(raw: unknown): AmountUnit {
  const u = String(raw ?? '').trim().toLowerCase();
  return isAmountUnit(u) ? u : DEFAULT_SEND_UNIT;
}
export type AmountErr = 'empty' | 'format' | 'ambiguous' | 'satsInt' | 'decimals' | 'zero' | 'price' | 'tooBig' | 'dust' | 'priceOld';
export type AmountResult = { ok: true; sats: number } | { ok: false; err: AmountErr; sats?: number };

export const MIN_SEND_SATS = DUST_LIMIT_SATS;
export const MAX_FIAT_RATE_AGE_MS = 15 * 60 * 1000;

export const isFiatUnit = (u: AmountUnit): u is 'usd' | 'eur' => u === 'usd' || u === 'eur';

/** RC2 (M2): plausibler Kurs für 1 BSV in USD/EUR – unter 0,50 oder über 1 000 000 gilt als kaputt/gefälscht (gleich wie Desktop). */
export const MIN_FIAT_RATE = 0.5;
export const MAX_FIAT_RATE = 1e6;
export function usableRate(p: unknown): p is number {
  return typeof p === 'number' && Number.isFinite(p) && p >= MIN_FIAT_RATE && p <= MAX_FIAT_RATE;
}

/**
 * Kurs für eine Einheit: nur Mainnet, nur die Währung selbst (EUR ist bei Rückfall-Kurs unbekannt → null).
 * RC2 (M2): nur ein BESTÄTIGTER Kurs (zwei Quellen stimmen überein, prices.checked) – gleich wie Desktop fiatPriceFor.
 */
export function fiatRateFor(unit: AmountUnit, prices: Prices | null, isMainnet: boolean): number | null {
  if (!isMainnet || !prices || !isFiatUnit(unit)) return null;
  if (prices.checked !== true) return null;
  const r = unit === 'eur' ? prices.EUR : prices.USD;
  return usableRate(r) ? r : null;
}

  /**
   * i18n-105: Betrag in allen Sprachen lesen. Liefert { whole, frac } (nur Ziffern, frac '' = keine Nachkommastellen)
   * oder { err: 'format' | 'ambiguous' }.
   * - Komma UND Punkt als Dezimaltrenner.
   * - Leerzeichen (auch geschützt \u00a0, schmal \u202f, dünn \u2009) sind nur Tausendertrenner; Gruppen müssen stimmen (1–3 Ziffern, dann 3er-Gruppen).
   * - Kommen Punkt und Komma beide vor, ist der letzte der Dezimaltrenner, der andere ein Tausendertrenner (1.234,5 / 1,234.5).
   * - Ein einzelner Trenner mit genau 3 Ziffern danach und 1–3 Ziffern davor (nicht 0) ist mehrdeutig (1.000 = 1 oder 1000?) → 'ambiguous'.
   * - Ein Trennerzeichen mehrfach ohne das andere (1.000.000) gilt als Tausendertrenner, wenn die Gruppen stimmen.
   * - Ziffern nur 0–9.
   */
export function splitAmountText(str: unknown): { whole?: string; frac?: string; err?: 'empty' | 'format' | 'ambiguous' } {
    const raw = String(str == null ? '' : str).trim()
    if (!raw) return { err: 'empty' }
    if (!/^[0-9.,\s\u00a0\u202f\u2009]+$/.test(raw)) return { err: 'format' }
    const hasSpace = /[\s\u00a0\u202f\u2009]/.test(raw)
    const groupsOk = function (intPart: string, seps: string) {
      // intPart: Ziffern + Tausendertrenner (Leerzeichen und/oder seps)
      const cls = '[\\s\\u00a0\\u202f\\u2009' + seps.replace('.', '\\.') + ']'
      if (!new RegExp(cls).test(intPart)) return /^\d+$/.test(intPart)
      const parts = intPart.split(new RegExp(cls))
      const used = intPart.match(new RegExp(cls, 'g')) || []
      const kinds: Record<string, number> = {}
      used.forEach(function (c) { kinds[/[\s\u00a0\u202f\u2009]/.test(c) ? ' ' : c] = 1 })
      if (Object.keys(kinds).length > 1) return false
      if (!/^[1-9]\d{0,2}$/.test(parts[0])) return false
      for (var i = 1; i < parts.length; i++) if (!/^\d{3}$/.test(parts[i])) return false
      return true
    }
    const strip = function (s: string) { return s.replace(/[\s\u00a0\u202f\u2009.,]/g, '') }
    const dots = (raw.match(/\./g) || []).length, commas = (raw.match(/,/g) || []).length
    let decPos = -1, groupSeps = ''
    if (dots && commas) {
      decPos = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','))
      const decCh = raw[decPos] as string
      const other = decCh === '.' ? ',' : '.'
      if ((decCh === '.' ? dots : commas) !== 1) return { err: 'format' }
      groupSeps = other
    } else if (dots + commas === 1) {
      const p = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','))
      const left = raw.slice(0, p), right = raw.slice(p + 1)
      if (!hasSpace && /^\d{3}$/.test(right) && /^[1-9]\d{0,2}$/.test(left)) return { err: 'ambiguous' }
      decPos = p
    } else if (dots + commas > 1) {
      groupSeps = dots ? '.' : ','
      if (!groupsOk(raw, groupSeps)) return { err: 'format' }
      return { whole: strip(raw), frac: '' }
    }
    let intPart = decPos < 0 ? raw : raw.slice(0, decPos)
    const frac = decPos < 0 ? '' : raw.slice(decPos + 1)
    if (!/^\d*$/.test(frac)) return { err: 'format' }
    if (intPart === '' && decPos >= 0) intPart = '0'
    if (hasSpace || groupSeps) { if (!groupsOk(intPart, groupSeps)) return { err: 'format' } }
    else if (!/^\d+$/.test(intPart)) return { err: 'format' }
    return { whole: strip(intPart), frac: frac }
  }

/** i18n-105: Eingabe (alle Sprachen) → maschinenlesbar mit Punkt, ohne Tausendertrenner; mehrdeutig/ungültig → null */
export function amountMachine(str: unknown): string | null {
  const sp = splitAmountText(str);
  if (sp.err || !/^\d+$/.test(sp.whole ?? '') || !/^\d*$/.test(sp.frac ?? '')) return null;
  const w = (sp.whole as string).replace(/^0+(?=\d)/, '');
  return sp.frac ? w + '.' + sp.frac : w;
}

export function parseAmount(str: unknown, unit: AmountUnit, price?: number | null): AmountResult {
  const sp = splitAmountText(str);
  if (sp.err) return { ok: false, err: sp.err as AmountErr };
  if (unit === 'sats') {
    if (sp.frac !== '') return { ok: false, err: 'satsInt' };
    const s = sp.whole as string;
    if (!/^\d+$/.test(s)) return { ok: false, err: 'format' };
    if (s.length > 16) return { ok: false, err: 'tooBig' };
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n > 21e14) return { ok: false, err: 'tooBig' };
    if (n <= 0) return { ok: false, err: 'zero' };
    return { ok: true, sats: n };
  }
  const whole = sp.whole as string;
  const frac = sp.frac ?? '';
  if (unit === 'bsv') {
    if (frac.length > 8) return { ok: false, err: 'decimals' };
    if (whole.length > 8) return { ok: false, err: 'tooBig' };
    const sats = Number(whole) * 1e8 + Number((frac + '00000000').slice(0, 8));
    if (!Number.isSafeInteger(sats) || sats > 21e14) return { ok: false, err: 'tooBig' };
    if (sats <= 0) return { ok: false, err: 'zero' };
    return { ok: true, sats };
  }
  if (isFiatUnit(unit)) {
    if (frac.length > 2) return { ok: false, err: 'decimals' };
    if (!usableRate(price)) return { ok: false, err: 'price' };
    if (whole.length > 12) return { ok: false, err: 'tooBig' };
    const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
    if (!Number.isSafeInteger(cents)) return { ok: false, err: 'tooBig' };
    if (cents <= 0) return { ok: false, err: 'zero' };
    const v = Math.round((cents * 1e6) / price);
    if (!Number.isSafeInteger(v) || v > 21e14) return { ok: false, err: 'tooBig' };
    if (v <= 0) return { ok: false, err: 'zero' };
    return { ok: true, sats: v };
  }
  return { ok: false, err: 'format' };
}

/** Betrag zum SENDEN: parseAmount + Untergrenze 55 sats ('dust') + Kurs-Alter bei USD/EUR ('priceOld'). */
export function parseSendAmount(str: unknown, unit: AmountUnit, price?: number | null, priceAt?: number | null, now: number = Date.now()): AmountResult {
  const r = parseAmount(str, unit, price);
  if (isFiatUnit(unit) && usableRate(price) && r.ok) {
    const at = Number(priceAt);
    if (!(at > 0) || now - at > MAX_FIAT_RATE_AGE_MS || at - now > 60_000) return { ok: false, err: 'priceOld' };
  }
  if (r.ok && r.sats < MIN_SEND_SATS) return { ok: false, err: 'dust', sats: r.sats };
  return r;
}

const decSep = (lang: string) => (localeDecSep(lang));

/** sats als Eingabetext in einer Einheit (Einheitenwechsel: gleicher Wert, nur andere Einheit). */
export function amountInputText(sats: number, unit: AmountUnit, price: number | null | undefined, lang: string): string {
  if (!(sats > 0)) return '';
  if (unit === 'sats') return String(sats);
  if (unit === 'bsv') {
    const whole = Math.floor(sats / 1e8);
    const frac = String(sats % 1e8).padStart(8, '0').replace(/0+$/, '');
    return String(whole) + (frac ? decSep(lang) + frac : '');
  }
  if (isFiatUnit(unit)) {
    if (!usableRate(price)) return '';
    return ((sats / 1e8) * price).toFixed(2).replace('.', decSep(lang));
  }
  return '';
}

/** Eingabe säubern (nur Ziffern, Komma, Punkt; Länge begrenzt). Gedeutet wird erst in parseAmount – streng, ohne stilles Runden. */
export function cleanAmountInput(raw: string): string {
  return String(raw ?? '').replace(/[^\d.,]/g, '').slice(0, 22);
}

/** R3 (Punkt 10): erlaubte Nachkommastellen je Einheit (sats ganzzahlig, BSV 8, USD/EUR 2). */
export function maxDecimals(unit: AmountUnit): number {
  return unit === 'sats' ? 0 : unit === 'bsv' ? 8 : 2;
}

/**
 * R3 (Punkt 10, Karl-Screenshots: unendlich viele Nullen möglich): Eingabe schon beim Tippen begrenzen.
 * - Leerzeichen (auch geschützte) und alles außer Ziffern/Komma/Punkt fallen weg.
 * - Höchstens `max` Nachkommastellen (weitere Ziffern werden nicht angenommen; bei BSV < 1 sat, bei USD/EUR < 1 Cent).
 * - sats (max 0): kein Trenner – getippter Trenner wird ignoriert.
 * - Führende Nullen: „007“ → „7“, „,5“ → „0,5“.
 * - Ein zweiter Trenner beim TIPPEN wird ignoriert. Wird ein Text mit mehreren Trennern EINGEFÜGT (z. B. „1.234,56“),
 *   rät die App nicht: der Text bleibt stehen und die Prüfung meldet „Betrag ungültig“.
 * - `dot`: Trenner immer als Punkt (Tresor/Tausch), sonst bleibt der getippte (DE-Komma).
 */
export function limitAmountInput(raw: string, max: number, prev = '', dot = false, typedHint?: boolean): string {
  const s = String(raw ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(/[^\d.,]/g, '').slice(0, 40);
  const seps = (s.match(/[.,]/g) ?? []).length;
  // typedHint: Desktop kennt den Eingabetyp (Einfügen/Tippen); Android (onChangeText) schätzt aus der Längenänderung
  const typed = typedHint ?? s.length - String(prev ?? '').length <= 1;
  if (seps > 1) {
    if (typed) return String(prev ?? '');
    return s.slice(0, 22); // eingefügt, mehrdeutig → stehen lassen, Prüfung meldet den Fehler
  }
  const i = s.search(/[.,]/);
  let whole = i < 0 ? s : s.slice(0, i);
  whole = whole.replace(/^0+(?=\d)/, '').slice(0, 16);
  if (i < 0) return whole;
  if (max <= 0) return typed ? String(prev ?? whole) : s.slice(0, 22); // sats: getippter Trenner ignoriert; eingefügt → Prüfung meldet „nur ganze Zahlen“
  if (whole === '') whole = '0';
  return whole + (dot ? '.' : s[i]) + s.slice(i + 1).slice(0, max);
}

/** Hinweistexte (DE/EN) – gleicher Inhalt wie Desktop amtErr_*. */
export const AMOUNT_ERR_TEXT: Record<AmountErr, [string, string]> = {
  empty: ['Bitte Betrag eingeben.', 'Please enter an amount.'],
  ambiguous: ["Betrag nicht eindeutig – „1.000“ kann 1 oder 1000 bedeuten. Bitte ohne Tausendertrenner schreiben, z. B. 1000 oder 1,5.", "Amount not clear – “1.000” can mean 1 or 1000. Please write it without a thousands separator, e.g. 1000 or 1.5."],
  format: ['Betrag ungültig – nur Ziffern und ein Komma.', 'Invalid amount – digits and one decimal point only.'],
  satsInt: ['Bei sats nur ganze Zahlen (keine Kommastellen).', 'sats must be whole numbers (no decimals).'],
  decimals: ['Zu viele Nachkommastellen (BSV höchstens 8, USD/EUR höchstens 2).', 'Too many decimals (BSV max. 8, USD/EUR max. 2).'],
  zero: ['Der Betrag muss größer als 0 sein.', 'The amount must be greater than 0.'],
  price: ['Kein bestätigter Kurs – Betrag in sats oder BSV eingeben.', 'No confirmed price – enter the amount in sats or BSV.'],
  tooBig: ['Betrag zu groß.', 'Amount too large.'],
  dust: ['Mindestens 55 sats (BSV-Untergrenze). Kleinere Beträge sendet die Wallet nicht.', 'At least 55 sats (BSV minimum). The wallet does not send smaller amounts.'],
  priceOld: ['Der Kurs ist veraltet – er wird neu geladen. Bitte kurz warten oder den Betrag in sats oder BSV eingeben.', 'The price is out of date – it is being reloaded. Please wait a moment or enter the amount in sats or BSV.'],
};
export function amountErrText(err: AmountErr, lang: string): string {
  const t = AMOUNT_ERR_TEXT[err] ?? AMOUNT_ERR_TEXT.format;
  return x(lang, 'amountErr.' + err, t[1]) ?? (/^de$/i.test(lang) ? t[0] : t[1]);
}
