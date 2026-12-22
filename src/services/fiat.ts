import { decSep, groupInt } from '../i18n/locale';
/**
 * r4 – Fiat-Anzeige (EUR/USD) neben BSV-Beträgen. Nur Anzeige, nie Grundlage für Beträge beim Senden.
 * Kursquelle (gleiche Regeln wie Desktop wallet-price.cjs):
 *   1. CoinGecko bitcoin-cash-sv in EUR und USD
 *   2. Rückfall: öffentlicher Datendienst, nur USD (EUR bleibt dann unbekannt)
 * Bei Fehler: „Kurs unbekannt“. Testnet-Coins haben keinen Kurs.
 */
import { dataApiBase, getNetwork } from './network';
import type { Currency } from './settings';
import { assertNoRedirect, readJsonCapped } from './httpSafe';

export const PRICE_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin-cash-sv&vs_currencies=eur,usd';
/**
 * RC2 (M2, 1.12.2026) – gleich wie Desktop wallet-price.cjs:
 *  - Plausibel ist nur ein Kurs von 0,50 bis 1 000 000 (pro BSV), nur als echte Zahl oder reiner Zahlentext.
 *  - Beide Quellen werden gefragt. Weichen sie um mehr als 20 % ab → kein Kurs („Kurs unsicher“).
 *  - checked: true nur, wenn beide übereinstimmen. Nur dann ist eine EINGABE in USD/EUR erlaubt (Anzeige „≈“ geht auch mit einer Quelle).
 */
export const MIN_RATE = 0.5;
export const MAX_RATE = 1e6;
export const MAX_DEVIATION = 0.2;
export type Prices = { EUR: number | null; USD: number; at: number; source: 'coingecko' | 'woc'; checked?: boolean };

/** Kurswert streng lesen: echte Zahl oder reiner Dezimaltext („45.12“) – nie true/null/[5]/„0x10“/„1e5“. */
export function rateNum(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && /^\d{1,9}(\.\d{1,12})?$/.test(v.trim())) return Number(v.trim());
  return NaN;
}
const okRate = (n: number) => Number.isFinite(n) && n >= MIN_RATE && n <= MAX_RATE;

/** CoinGecko-Antwort prüfen (rein, getestet): beide Kurse müssen plausible Zahlen sein. */
export function parsePrices(data: any, now = Date.now()): Prices | null {
  const row = data?.['bitcoin-cash-sv'];
  const eur = rateNum(row?.eur);
  const usd = rateNum(row?.usd);
  if (!okRate(eur) || !okRate(usd)) return null;
  // Prüfung 2026-11 (wie Desktop): EUR und USD müssen zueinander passen (Kursverhältnis grob 0,6–1,4), sonst kaputt/gefälscht
  const ratio = eur / usd;
  if (!(ratio >= 0.6 && ratio <= 1.4)) return null;
  return { EUR: eur, USD: usd, at: now, source: 'coingecko' };
}

/** Rückfall: nur USD. EUR ist null. */
export function parseWocUsd(data: any, now = Date.now()): Prices | null {
  const n = rateNum(data && typeof data === 'object' ? data.rate : data);
  if (!okRate(n)) return null;
  return { EUR: null, USD: n, at: now, source: 'woc' };
}

/** Beide Ergebnisse zusammenführen (rein, getestet). null = kein / unsicherer Kurs. Gleich wie Desktop combinePrices (dort Fehler statt null). */
export function combinePrices(cg: Prices | null, woc: Prices | null): Prices | null {
  if (cg && woc) {
    const dev = Math.abs(cg.USD - woc.USD) / woc.USD;
    if (!(dev <= MAX_DEVIATION)) return null;
    return { ...cg, checked: true };
  }
  if (cg) return { ...cg, checked: false };
  if (woc) return { ...woc, checked: false };
  return null;
}

/**
 * 1.0.5 Kurs-Fix: Zeitlimit, das einen blockierten JS-Thread nicht als Netz-Zeitüberschreitung wertet.
 * Läuft der Zeitgeber deutlich zu spät (JS war mit Rechnen beschäftigt, z. B. Adress-Ableitungen beim Laden),
 * ist die Antwort oft schon da und wartet nur auf Verarbeitung. Dann einmal eine kurze Nachfrist geben statt abzubrechen.
 * Rückgabe: Funktion zum Abbrechen des Zeitgebers.
 */
export function armTimeout(
  onTimeout: () => void,
  timeoutMs: number,
  opts: { now?: () => number; set?: (fn: () => void, ms: number) => any; clear?: (h: any) => void; lateMs?: number; graceMs?: number } = {},
): () => void {
  const now = opts.now ?? Date.now;
  const set = opts.set ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clear = opts.clear ?? ((h: any) => clearTimeout(h));
  const lateMs = opts.lateMs ?? 1000;
  const graceMs = opts.graceMs ?? 3000;
  let graced = false;
  let h: any = null;
  const arm = (ms: number) => {
    const due = now() + ms;
    h = set(() => {
      h = null;
      if (!graced && now() - due > lateMs) { graced = true; arm(graceMs); return; }
      onTimeout();
    }, ms);
  };
  arm(timeoutMs);
  return () => { if (h != null) clear(h); h = null; };
}

async function getJsonQuiet(url: string, timeoutMs = 10000): Promise<any | null> {
  try {
    const ctrl = new AbortController();
    const cancel = armTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' }, redirect: 'error' as any });
      assertNoRedirect(url, r); // RC2 (M5)
      if (!r.ok) return null;
      return await readJsonCapped(r, 64 * 1024); // RC2 (M5): Kurs-Antworten sind klein – höchstens 64 KB
    } finally {
      cancel();
    }
  } catch {
    return null;
  }
}

export async function fetchPrices(): Promise<Prices | null> {
  if (getNetwork() !== 'main') return null;
  const [cg, w] = await Promise.all([getJsonQuiet(PRICE_URL), getJsonQuiet(`${dataApiBase('main')}/exchangerate`)]);
  return combinePrices(cg == null ? null : parsePrices(cg), w == null ? null : parseWocUsd(w));
}

/** Fiat-Betrag als Text: DE „1.234,56 €“, EN „$1,234.56“. Kleine Beträge bekommen mehr Nachkommastellen. */
export function formatFiat(amount: number, currency: Currency, lang: string): string {
  if (!Number.isFinite(amount)) return '—';
  const abs = Math.abs(amount);
  const dec = abs > 0 && abs < 0.01 ? 4 : 2;
  const fixed = abs.toFixed(dec);
  const [int, frac] = fixed.split('.');
  const dsep = decSep(lang);
  const grouped = groupInt(int, lang);
  const body = grouped + dsep + frac;
  const sign = amount < 0 ? '−' : '';
  const less = abs > 0 && abs < 0.0001 ? (lang === 'DE' ? '< ' : '< ') : '';
  const shown = abs > 0 && abs < 0.0001 ? '0' + dsep + '0001' : body;
  return currency === 'EUR' ? `${sign}${less}${shown} €` : `${sign}${less}$${shown}`;
}

/** sats → Fiat-Text; ohne Kurs: null (Aufrufer zeigt nichts oder „Kurs unbekannt“). */
export function satsToFiatText(sats: number, prices: Prices | null, currency: Currency, lang: string): string | null {
  if (!prices || !Number.isFinite(sats)) return null;
  const rate = prices[currency];
  if (!(rate != null && rate > 0)) return null;
  return formatFiat((sats / 1e8) * rate, currency, lang);
}

/** „Ungefähr“-Zeichen zuerst: „≈ 12,34 €“ */
export function approxFiat(sats: number, prices: Prices | null, currency: Currency, lang: string): string | null {
  const t = satsToFiatText(sats, prices, currency, lang);
  return t ? '≈ ' + t : null;
}

/** R3 (Punkt 12): Wert der BSV-Seite beim Tausch – USD immer, dazu die gewählte Währung, wenn sie nicht USD ist. */
export function swapValueText(sats: number, prices: Prices | null, currency: Currency, lang: string): string | null {
  const usd = satsToFiatText(sats, prices, 'USD' as Currency, lang);
  const own = currency === ('USD' as Currency) ? null : satsToFiatText(sats, prices, currency, lang);
  if (!usd && !own) return null;
  return '≈ ' + [usd, own].filter(Boolean).join(' · ');
}

/** Fiat → sats (für Eingabe in Fiat; gerundet auf ganze sats). */
export function fiatToSats(fiat: number, prices: Prices | null, currency: Currency): number | null {
  if (!prices || !Number.isFinite(fiat) || fiat < 0) return null;
  const rate = prices[currency];
  if (!(rate != null && rate > 0)) return null;
  return Math.round((fiat / rate) * 1e8);
}

/** Standardwährung nach Gerätesprache: Deutsch → EUR, sonst USD. */
export function defaultCurrency(locale?: string): Currency {
  try {
    const loc = locale ?? (Intl.DateTimeFormat().resolvedOptions().locale || '');
    return /^de\b/i.test(loc) ? 'EUR' : 'USD';
  } catch {
    return 'USD';
  }
}
