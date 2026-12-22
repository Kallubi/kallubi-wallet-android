import { isLang, type Lang } from '@/i18n/lang';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { DEEP_SCAN_OPTIONS, GAP_LIMIT_RECEIVE, AUTO_LOCK_CHOICES, AUTO_LOCK_DEFAULT_MIN } from '../config/wallet';

/* ------------------------------------------------------------------ */
/* r2: weitere Einstellungen (nur Anzeige/Bedienung, keine Geheimnisse) */
/* ------------------------------------------------------------------ */

/* r3: Netzwerk-Wahl (Mainnet/Testnet) – nur Anzeige/Bedienung, keine Geheimnisse */
import type { Net } from './network';
import { defaultCurrency } from './fiat';
import { SEND_UNIT_KEY, isAmountUnit, parseSavedSendUnit, type AmountUnit } from './amountInput';

/* r4: Haftungshinweis – Zustimmung (Version + Zeitpunkt). Swap-Adresse ist fest im Build (kein Nutzer-Feld). */
import { DISCLAIMER_VERSION } from '../config/legal';

const GAP_KEY = 'kallubi_scan_gap_v1';
export const GAP_CHOICES: number[] = [GAP_LIMIT_RECEIVE, ...DEEP_SCAN_OPTIONS];

/** Eingestellte Suchtiefe (Gap-Limit) – Standard 20. */
export async function getScanGap(): Promise<number> {
  try {
    const raw = Platform.OS === 'web' ? globalThis.localStorage?.getItem(GAP_KEY) : await SecureStore.getItemAsync(GAP_KEY);
    const n = Number(raw);
    return GAP_CHOICES.includes(n) ? n : GAP_LIMIT_RECEIVE;
  } catch {
    return GAP_LIMIT_RECEIVE;
  }
}

export async function setScanGap(n: number): Promise<void> {
  if (!GAP_CHOICES.includes(n)) throw new Error('Ungültige Suchtiefe');
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(GAP_KEY, String(n));
  else await SecureStore.setItemAsync(GAP_KEY, String(n));
}

const LANG_KEY = 'kallubi_lang_v1';
const ADV_KEY = 'kallubi_advanced_v1';
const LOCK_KEY = 'kallubi_autolock_v1';

async function readPref(key: string): Promise<string | null> {
  try {
    return Platform.OS === 'web' ? globalThis.localStorage?.getItem(key) ?? null : await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}
async function writePref(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, value);
    else await SecureStore.setItemAsync(key, value);
  } catch {
    /* Einstellung nicht gespeichert – App funktioniert trotzdem */
  }
}

/** Gerätesprache: Deutsch, wenn das Handy auf Deutsch steht, sonst Englisch.
 *  i18n-105: eine unterstützte Systemsprache (zh, es, pt, ru, fr, ja, ko, tr, id, vi) wird verwendet, sonst Englisch. */
export function deviceLang(): Lang {
  try {
    const loc = Intl.DateTimeFormat().resolvedOptions().locale || '';
    if (/^de\b/i.test(loc)) return 'DE';
    const code = loc.toLowerCase().split(/[-_]/)[0];
    const map: Record<string, Lang> = { zh: 'zh-Hans', es: 'es', pt: 'pt-BR', ru: 'ru', fr: 'fr', ja: 'ja', ko: 'ko', tr: 'tr', id: 'id', in: 'id', vi: 'vi' };
    return map[code] ?? 'EN';
  } catch {
    return 'EN';
  }
}
export async function getLangPref(): Promise<Lang> {
  const v = await readPref(LANG_KEY);
  return isLang(v) ? (v as Lang) : deviceLang();
}
export const setLangPref = (l: Lang) => writePref(LANG_KEY, l);

export async function getAdvancedPref(): Promise<boolean> {
  return (await readPref(ADV_KEY)) === '1';
}
export const setAdvancedPref = (on: boolean) => writePref(ADV_KEY, on ? '1' : '0');

export async function getAutoLockPref(): Promise<number> {
  const raw = await readPref(LOCK_KEY);
  const n = raw == null ? NaN : Number(raw);
  return (AUTO_LOCK_CHOICES as readonly number[]).includes(n) ? n : AUTO_LOCK_DEFAULT_MIN;
}
export async function setAutoLockPref(min: number): Promise<void> {
  if (!(AUTO_LOCK_CHOICES as readonly number[]).includes(min)) throw new Error('Ungültige Auto-Sperre');
  await writePref(LOCK_KEY, String(min));
}
const NET_KEY = 'kallubi_network_v1';
export async function getNetworkPref(): Promise<Net> {
  return (await readPref(NET_KEY)) === 'test' ? 'test' : 'main';
}
export const setNetworkPref = (n: Net) => writePref(NET_KEY, n === 'test' ? 'test' : 'main');

/* ------------------------------------------------------------------ */
/* r4: Erscheinungsbild, Währung, Privat-Modus (nur Anzeige-Einstellungen) */
/* ------------------------------------------------------------------ */
export type ThemePref = 'system' | 'dark' | 'light';
export type Currency = 'EUR' | 'USD';
const THEME_KEY = 'kallubi_theme_v1';
const CUR_KEY = 'kallubi_currency_v1';
const HIDE_KEY = 'kallubi_hide_amounts_v1';

export async function getThemePref(): Promise<ThemePref> {
  const v = await readPref(THEME_KEY);
  if (v === 'dark' || v === 'light' || v === 'system') return v;
  return 'dark'; // keine gespeicherte Wahl → Standard dunkel; vorhandene Wahl bleibt
}
export const setThemePref = (p: ThemePref) => writePref(THEME_KEY, p);

export { defaultCurrency } from './fiat';
export async function getCurrencyPref(): Promise<Currency> {
  const v = await readPref(CUR_KEY);
  return v === 'EUR' || v === 'USD' ? v : defaultCurrency();
}
export const setCurrencyPref = (c: Currency) => writePref(CUR_KEY, c);

/** Sendeeinheit: Standard BSV; eine gespeicherte gültige Wahl (sats/bsv/usd/eur) bleibt. */
export async function getSendUnitPref(): Promise<AmountUnit> {
  return parseSavedSendUnit(await readPref(SEND_UNIT_KEY));
}
export async function setSendUnitPref(u: AmountUnit): Promise<void> {
  if (!isAmountUnit(u)) return;
  await writePref(SEND_UNIT_KEY, u);
}

export async function getHideAmountsPref(): Promise<boolean> {
  return (await readPref(HIDE_KEY)) === '1';
}
export const setHideAmountsPref = (on: boolean) => writePref(HIDE_KEY, on ? '1' : '0');
const DISC_KEY = 'kallubi_disclaimer_v1';
export async function getDisclaimerAccepted(): Promise<{ version: number; at: number } | null> {
  try {
    const raw = await readPref(DISC_KEY);
    const j = raw ? JSON.parse(raw) : null;
    return j && j.version === DISCLAIMER_VERSION && typeof j.at === 'number' ? j : null;
  } catch { return null; }
}
export const setDisclaimerAccepted = () => writePref(DISC_KEY, JSON.stringify({ version: DISCLAIMER_VERSION, at: Date.now() }));
/* r10b: Das Feld „eigener Swap-Server“ ist entfernt. Ein evtl. noch gespeicherter
 * Wert unter 'kallubi_swap_proxy_v1' wird nicht mehr gelesen und hat keine Wirkung.
 */

/* r4: Update-Prüfung – letzter Zeitpunkt + automatische Prüfung an/aus (Standard an) */
const UPD_LAST_KEY = 'kallubi_update_last_v1';
const UPD_AUTO_KEY = 'kallubi_update_auto_v1';
export async function getLastUpdateCheck(): Promise<number | null> {
  const n = Number(await readPref(UPD_LAST_KEY));
  return Number.isFinite(n) && n > 0 ? n : null;
}
export const setLastUpdateCheck = (ms: number) => writePref(UPD_LAST_KEY, String(ms));
export async function getAutoUpdatePref(): Promise<boolean> { return (await readPref(UPD_AUTO_KEY)) !== '0'; }
export const setAutoUpdatePref = (on: boolean) => writePref(UPD_AUTO_KEY, on ? '1' : '0');

/** r4 (Runde 3): jüngster akzeptierter Manifest-Zeitpunkt (ms) – Schutz gegen Rollback auf ältere signierte Manifeste */
const UPD_ISSUED_KEY = 'kallubi_update_issued_v1';
export async function getLastUpdateIssued(): Promise<number | null> {
  const n = Number(await readPref(UPD_ISSUED_KEY));
  return Number.isFinite(n) && n > 0 ? n : null;
}
export const setLastUpdateIssued = (ms: number) => writePref(UPD_ISSUED_KEY, String(ms));
