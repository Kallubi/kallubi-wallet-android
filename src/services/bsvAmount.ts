import { decSep, groupInt } from '../i18n/locale';
/** Launch-Fix 8.12.2026 (Befund C): nie mehr als alle BSV der Welt (21 Mio.) – wie Desktop und send.ts (MAX_MONEY_SATS). */
export const MAX_BSV_SATS = 2_100_000_000_000_000;

/** r4 – BSV-Betrag ⇄ sats (streng, ohne Rundungsfehler). Gemeinsam für Senden, Tresor, Zahlungsanfrage, Tausch. */
export function bsvToSats(v: unknown): number {
  const s =
    typeof v === 'number'
      ? Number.isFinite(v) ? v.toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : ''
      : String(v == null ? '' : v).trim();
  if (!/^\d{1,9}(\.\d{1,8})?$/.test(s)) throw new Error('Ungültiger Betrag');
  const parts = s.split('.');
  const sats = Number(parts[0]) * 1e8 + Number(((parts[1] || '') + '00000000').slice(0, 8));
  if (!Number.isSafeInteger(sats) || sats <= 0 || sats > MAX_BSV_SATS) throw new Error('Ungültiger Betrag');
  return sats;
}

export function satsToBsvStr(sats: number): string {
  const n = Math.floor(Number(sats));
  const whole = Math.floor(n / 1e8);
  const frac = String(n % 1e8).padStart(8, '0').replace(/0+$/, '');
  return frac ? whole + '.' + frac : String(whole);
}


/** Sichtbares BSV-Format (nur Anzeige, 8 Nachkommastellen, ganze Sats). DE: 0,40000000 / 1.234,00000000 – EN: 0.40000000 / 1,234.00000000. */
export function formatBsvDisplay(sats: number, lang: string): string {
  if ((sats as unknown) == null || (sats as unknown) === '') return '—'; // fehlend nie als 0 zeigen
  const n = Math.trunc(Number(sats));
  if (!Number.isFinite(n)) return '—';
  const neg = n < 0;
  const a = Math.abs(n);
  const whole = Math.floor(a / 1e8);
  const frac = String(a % 1e8).padStart(8, '0');
  // i18n-105: Tausender- und Dezimaltrenner der gewählten Sprache (ganze Sats, keine Rundung)
  return (neg ? '−' : '') + groupInt(String(whole), lang) + decSep(lang) + frac;
}
